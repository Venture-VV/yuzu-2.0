// 人脸 2.0 采集引擎（方案 B · 端云协同）：
//   · 主引擎（runEnrollVk）：微信原生 VisionKit（wx.createVKSession face mode=2）+ camera.onCameraFrame 实时检测人脸居中、
//     距离与左右偏航角，转头到位瞬间自动抓取当前 RGBA 帧，并通过纯 TS 标准 Baseline JPEG 编码器（jpeg.ts）在内存直出
//     长边 640 JPEG（彻底规避 iOS 离屏 <canvas type="2d"> + wx.canvasToTempFilePath 不回调卡死、零快门卡顿、无 EXIF 坑）；
//   · 自动降级引擎（runEnrollTimer）：老版本微信 / 不支持 VK / 开发者工具 / 2.5 秒无 VK 回调时无缝切换，
//     采用「先拍后压」（先按脚本连续拍完原图、单帧异常自动补拍 1 次，全部拍完后再统一压缩转 base64），所有原生回调均带超时兜底；
//   · 刷脸打卡（runScript / grabFrame）：保留兼容（pages/punch/index.ts 共用），并修复本地错误被 messageOf 吞掉的问题；
//   · 交帧接口（submitChallengeFrames）：独立 30 秒超时 + 弱网按同一 challengeId 幂等重试一次，附带脱敏设备与采集模式摘要。

import type { FaceChallengeFrame, FaceChallengeResult, LivenessAction } from '../../../src/shared/oa-face';
import { apiError, call, isOffline } from './api';
import type { VkAnchorRaw, VkGuideDirection } from './face-vk';
import { parseVkAnchor, VkEnrollTracker } from './face-vk';
import { encodeRgbaToJpeg, uint8ToBase64 } from './jpeg';
import type { VoiceKey } from './speech';

/** 照抄 oa-face.ts 的 LIVENESS_ACTION_PROMPTS */
export const LIVENESS_ACTION_PROMPTS: Record<LivenessAction, string> = { left: '慢慢向左转头', right: '慢慢向右转头' };
/** 照抄 oa-face.ts 的 LIVENESS_CAPTURE */
export const LIVENESS_CAPTURE = { framesPerAction: 3, intervalMs: 350, leadMs: 700, maxFrameBytes: 200000 } as const;

/** 交帧接口超时（毫秒，对齐网页端 30 秒，弱网与模型冷启动不误判超时） */
export const FACE_FRAMES_TIMEOUT_MS = 30000;

/** 脚本的一步：先说（字幕 + 语音，空 = 不说），再等多久，再抓不抓帧 */
export interface CaptureStep {
  say: string;
  waitMs: number;
  grab: FaceChallengeFrame['step'] | null;
}

/** 一次拍摄按什么顺序提示、抓帧（与网页一样） */
export function captureScript(purpose: 'enroll' | 'punch', actions: readonly LivenessAction[]): CaptureStep[] {
  const out: CaptureStep[] = [{ say: '请正对镜头', waitMs: purpose === 'enroll' ? 1800 : 900, grab: 'start' }];
  actions.forEach((action, i) => {
    out.push({ say: `请${LIVENESS_ACTION_PROMPTS[action]}`, waitMs: LIVENESS_CAPTURE.leadMs + 600, grab: i });
    for (let k = 1; k < LIVENESS_CAPTURE.framesPerAction; k += 1) out.push({ say: '', waitMs: LIVENESS_CAPTURE.intervalMs, grab: i });
  });
  if (purpose === 'enroll') out.push({ say: '请再正对镜头', waitMs: 1500, grab: 'end' });
  else out.push({ say: '', waitMs: 500, grab: 'end' });
  return out;
}

/** 录入要说的几句（不重复；本地语音包按文本映射） */
export function scriptPhrases(purpose: 'enroll' | 'punch', actions: readonly LivenessAction[]): string[] {
  const said = captureScript(purpose, actions)
    .map((s) => s.say)
    .filter(Boolean);
  if (purpose === 'enroll') said.push('录好了', '没录好，请再来一次');
  return said.filter((s, i) => said.indexOf(s) === i);
}

/** 压缩后的宽：长边 640（本来就不到 640 的不放大） */
export function compressedWidthOf(width: number, height: number): number {
  const long = Math.max(width, height);
  if (long <= 640) return width;
  return Math.max(1, Math.round((width * 640) / long));
}

/** base64 解出来有多少字节 */
export const base64Bytes = (b64: string): number => Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);

/** 拍摄、交帧时门店系统回的错误码 → 要不要清掉这次拍摄重来 */
export const FACE_RETAKE_CODES = ['FACE_QUALITY', 'FACE_CHALLENGE_INVALID', 'FACE_CHALLENGE_USED', 'FACE_CHALLENGE_EXPIRED', 'FACE_MISMATCH'];

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 脱敏设备摘要（仅机型、系统与微信基础库版本，供服务端排查特定机型兼容问题） */
export function deviceSummary(): string {
  try {
    const d = wx.getDeviceInfo();
    const appBase = typeof wx.getAppBaseInfo === 'function' ? wx.getAppBaseInfo() : null;
    const sdk = appBase && appBase.SDKVersion ? ` wx/${appBase.SDKVersion}` : '';
    return `staffmp ${d.brand || ''} ${d.model || ''} ${d.system || ''}${sdk}`.replace(/\s+/g, ' ').trim().slice(0, 120);
  } catch {
    return 'staffmp';
  }
}

/** 判断当前运行环境是否尝试启用 VisionKit（开发者工具模拟器不支持 VK，直接跳过） */
export function canTryVisionKit(): boolean {
  try {
    const d = wx.getDeviceInfo();
    if (d && d.platform === 'devtools') return false;
  } catch {
    // 读不到平台信息时照旧看 canIUse
  }
  try {
    const anyWx = wx as unknown as { createVKSession?: unknown; canIUse?: (s: string) => boolean };
    return typeof anyWx.createVKSession === 'function' && (!anyWx.canIUse || anyWx.canIUse('createVKSession'));
  } catch {
    return false;
  }
}

/** 开拍前先核对并申请相机权限，避免权限弹窗和倒计时同时抢跑 */
export function ensureCameraPermission(): Promise<'ok' | 'denied'> {
  return new Promise((resolve) => {
    wx.getSetting({
      success: (res) => {
        const cur = res.authSetting['scope.camera'];
        if (cur === true) return resolve('ok');
        if (cur === false) return resolve('denied');
        wx.authorize({
          scope: 'scope.camera',
          success: () => resolve('ok'),
          fail: () => resolve('denied'),
        });
      },
      fail: () => resolve('ok'),
    });
  });
}

function unlinkQuiet(paths: readonly string[]): void {
  if (!paths.length) return;
  try {
    const fs = wx.getFileSystemManager();
    for (let i = 0; i < paths.length; i++) {
      try {
        fs.unlinkSync(paths[i]!);
      } catch {
        // 清理临时文件失败不影响主流程
      }
    }
  } catch {
    // 忽略
  }
}

const NATIVE_OP_TIMEOUT_MS = 8000;

function withTimeout<T>(task: (done: (v: T) => void, fail: (e: unknown) => void) => void, code: string, timeoutMsg: string, ms = NATIVE_OP_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(apiError(code, timeoutMsg, 0));
    }, ms);
    const done = (v: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(v);
    };
    const fail = (e: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(e);
    };
    try {
      task(done, fail);
    } catch (e) {
      fail(e);
    }
  });
}

function takePhoto(camera: WechatMiniprogram.CameraContext): Promise<string> {
  return withTimeout(
    (resolve, reject) => {
      camera.takePhoto({
        quality: 'normal',
        selfieMirror: false,
        success: (r) => resolve(r.tempImagePath),
        fail: (e) => reject(apiError('CAMERA_CAPTURE', `拍照失败，请检查相机是否被占用或重试（${e.errMsg || 'camera'}）`, 0)),
      });
    },
    'CAMERA_CAPTURE',
    '相机拍照响应超时，请关闭占用相机的其他应用后重试',
  );
}

/** 拍照带 1 次快速补拍：部分安卓机连拍偶发失败时自动重试，不让整次白录 */
async function takePhotoSafe(camera: WechatMiniprogram.CameraContext, alive: () => boolean): Promise<string> {
  try {
    return await takePhoto(camera);
  } catch (firstErr) {
    if (!alive()) throw apiError('CAPTURE_ABORTED', '拍摄已中断', 0);
    await wait(180);
    if (!alive()) throw apiError('CAPTURE_ABORTED', '拍摄已中断', 0);
    try {
      return await takePhoto(camera);
    } catch {
      throw firstErr;
    }
  }
}

function imageInfo(src: string): Promise<{ width: number; height: number }> {
  return withTimeout(
    (resolve, reject) => {
      wx.getImageInfo({
        src,
        success: (r) => resolve({ width: r.width, height: r.height }),
        fail: (e) => reject(apiError('CAMERA_CAPTURE', `读取照片信息失败，请重试（${e.errMsg || 'image'}）`, 0)),
      });
    },
    'CAMERA_CAPTURE',
    '读取照片信息超时，请重试',
  );
}

function compress(src: string, width: number, quality: number): Promise<string> {
  return withTimeout(
    (resolve, reject) => {
      wx.compressImage({
        src,
        quality,
        compressedWidth: width,
        success: (r) => resolve(r.tempFilePath),
        fail: (e) => reject(apiError('CAMERA_CAPTURE', `压缩照片失败，请重试（${e.errMsg || 'compress'}）`, 0)),
      });
    },
    'CAMERA_CAPTURE',
    '压缩照片超时，请重试',
  );
}

/** 把一张临时照片压成长边 640 的 JPEG → base64（超过 200KB 自动降质重压） */
export async function compressPhotoToBase64(rawPath: string): Promise<string> {
  const { width, height } = await imageInfo(rawPath);
  const fs = wx.getFileSystemManager();
  const temps: string[] = [];
  try {
    for (const quality of [80, 60, 40]) {
      const path = await compress(rawPath, compressedWidthOf(width, height), quality);
      if (path !== rawPath) temps.push(path);
      const data = fs.readFileSync(path, 'base64') as string;
      if (base64Bytes(data) <= LIVENESS_CAPTURE.maxFrameBytes) return data;
    }
    throw apiError('PHOTO_TOO_LARGE', '照片体积过大，请换光线均匀的地方重试', 0);
  } finally {
    unlinkQuiet(temps);
  }
}

/** 抓一帧（刷脸打卡共用）：拍一张（不镜像）→ 长边 640 的 JPEG → base64 */
export async function grabFrame(camera: WechatMiniprogram.CameraContext): Promise<string> {
  const raw = await takePhoto(camera);
  try {
    return await compressPhotoToBase64(raw);
  } finally {
    unlinkQuiet([raw]);
  }
}

/** 按脚本提示、抓帧（刷脸打卡共用）；抓不到的帧整次作废 */
export async function runScript(camera: WechatMiniprogram.CameraContext, script: readonly CaptureStep[], say: (text: string) => void, alive: () => boolean): Promise<FaceChallengeFrame[]> {
  const frames: FaceChallengeFrame[] = [];
  for (const step of script) {
    if (step.say) say(step.say);
    await wait(step.waitMs);
    if (!alive()) throw apiError('CAPTURE_ABORTED', '拍摄已中断', 0);
    if (step.grab !== null) frames.push({ step: step.grab, data: await grabFrame(camera) });
  }
  return frames;
}

// ───────── 人脸录入双引擎采集（VisionKit 实时引导 + 增强定时先拍后压兜底） ─────────

export interface EnrollGuideState {
  mode: 'vk' | 'timer';
  stepIndex: number;
  totalSteps: number;
  direction: VkGuideDirection;
  title: string;
  hint: string;
  aligned: boolean;
  progress: number;
}

export interface EnrollCaptureCallbacks {
  alive: () => boolean;
  onGuide: (g: EnrollGuideState) => void;
  onVoice: (key: VoiceKey) => void;
  onEncoding: () => void;
}

export interface EnrollCaptureResult {
  frames: FaceChallengeFrame[];
  mode: 'vk' | 'timer';
}

interface CameraFramePayload {
  width: number;
  height: number;
  data: ArrayBuffer;
}

interface VkSessionLike {
  on(event: 'updateAnchors' | 'removeAnchors', cb: (anchors: VkAnchorRaw[]) => void): void;
  start(cb: (errno: unknown) => void): void;
  stop(): void;
  destroy?(): void;
  detectFace(opts: { frameBuffer: ArrayBuffer; width: number; height: number; scoreThreshold: number; sourceType: number; modelMode: number }): void;
}

/** 把 RGBA 像素缩放（最近邻，长边压到 640）成新 RGBA 缓冲，供纯内存 JPEG 编码 */
export function downscaleRgba(src: Uint8ClampedArray, width: number, height: number, maxLong = 640): { width: number; height: number; data: Uint8ClampedArray } {
  const long = Math.max(width, height);
  if (long <= maxLong) return { width, height, data: src };
  const scale = maxLong / long;
  const dw = Math.max(1, Math.round(width * scale));
  const dh = Math.max(1, Math.round(height * scale));
  const dst = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) / scale));
      const s = (sy * width + sx) * 4;
      const d = (y * dw + x) * 4;
      dst[d] = src[s]!;
      dst[d + 1] = src[s + 1]!;
      dst[d + 2] = src[s + 2]!;
      dst[d + 3] = 255;
    }
  }
  return { width: dw, height: dh, data: dst };
}

/** 纯内存把 RGBA 帧缩放并编码为标准 Baseline JPEG Base64（不经 Canvas / 临时文件，彻底避开 iOS canvasToTempFilePath 卡死） */
export function encodeRgbaToBase64(rgba: Uint8ClampedArray, width: number, height: number): string {
  const scaled = downscaleRgba(rgba, width, height, 640);
  for (const q of [80, 62, 46]) {
    const jpeg = encodeRgbaToJpeg(scaled.data, scaled.width, scaled.height, q);
    if (jpeg.byteLength <= LIVENESS_CAPTURE.maxFrameBytes) return uint8ToBase64(jpeg);
  }
  throw apiError('PHOTO_TOO_LARGE', '照片体积过大，请换光线均匀的地方重试', 0);
}

/**
 * VisionKit 实时跟拍：
 *   · 尝试启动 wx.createVKSession（face mode=2）+ camera.onCameraFrame；
 *   · 若启动失败或 2.5 秒无检测回调，返回 null 由外层无缝降级到增强定时采集；
 *   · 拍完后立即关闭镜头、切到核对阶段，再分帧让出事件循环做纯内存 JPEG 编码。
 */
async function runEnrollVk(camera: WechatMiniprogram.CameraContext, actions: readonly LivenessAction[], cb: EnrollCaptureCallbacks): Promise<FaceChallengeFrame[] | null> {
  if (!canTryVisionKit()) return null;

  const anyWx = wx as unknown as {
    createVKSession(opts: { track: { face: { mode: number } }; version: string }): VkSessionLike;
  };
  let session: VkSessionLike;
  try {
    session = anyWx.createVKSession({ track: { face: { mode: 2 } }, version: 'v1' });
  } catch {
    return null;
  }

  const tracker = new VkEnrollTracker(actions);
  const captured: Array<{ step: FaceChallengeFrame['step']; width: number; height: number; rgba: Uint8ClampedArray }> = [];
  let listener: WechatMiniprogram.CameraFrameListener | null = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    try {
      if (listener) listener.stop();
    } catch {
      // 忽略
    }
    try {
      session.stop();
      if (session.destroy) session.destroy();
    } catch {
      // 忽略
    }
  };

  const vkOutcome = await new Promise<'done' | 'fallback' | { error: string }>((resolve) => {
    let settled = false;
    let inFlight = false;
    let lastFeedAt = 0;
    let lastAnchorAt = 0;
    let gotAnyAnchor = false;
    let latestFrame: CameraFramePayload | null = null;
    const finish = (v: 'done' | 'fallback' | { error: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(bootTimer);
      clearInterval(aliveTimer);
      cleanup();
      resolve(v);
    };

    const bootTimer = setTimeout(() => {
      if (!gotAnyAnchor) finish('fallback');
    }, 2500);

    const aliveTimer = setInterval(() => {
      if (!cb.alive()) {
        finish({ error: '拍摄已中断' });
        return;
      }
      if (gotAnyAnchor && lastAnchorAt > 0 && Date.now() - lastAnchorAt > 8000) {
        finish({ error: '摄像头实时画面中断，请重新录入' });
      }
    }, 200);

    const handleAnchors = (anchors: VkAnchorRaw[]) => {
      if (settled || !cb.alive()) return;
      gotAnyAnchor = true;
      lastAnchorAt = Date.now();
      inFlight = false;
      const frame = latestFrame;
      if (!frame) return;
      const sample = parseVkAnchor(anchors, frame.width, frame.height, lastAnchorAt);
      const out = tracker.step(sample);
      cb.onGuide({
        mode: 'vk',
        stepIndex: out.stepIndex,
        totalSteps: out.totalSteps,
        direction: out.direction,
        title: out.title,
        hint: out.hint,
        aligned: out.aligned,
        progress: out.progress,
      });
      if (out.voice) cb.onVoice(out.voice);
      if (out.capture !== null) {
        captured.push({
          step: out.capture,
          width: frame.width,
          height: frame.height,
          rgba: new Uint8ClampedArray(frame.data).slice(),
        });
      }
      if (out.error) {
        finish({ error: out.error });
        return;
      }
      if (out.done) {
        finish('done');
      }
    };

    session.on('updateAnchors', handleAnchors);
    session.on('removeAnchors', () => handleAnchors([]));

    session.start((errno) => {
      if (errno || settled || !cb.alive()) {
        finish('fallback');
        return;
      }
      const init = tracker.initialView();
      cb.onGuide({
        mode: 'vk',
        stepIndex: init.stepIndex,
        totalSteps: init.totalSteps,
        direction: init.direction,
        title: init.title,
        hint: init.hint,
        aligned: init.aligned,
        progress: init.progress,
      });
      if (init.voice) cb.onVoice(init.voice);

      try {
        listener = camera.onCameraFrame((frame) => {
          if (settled || !cb.alive()) return;
          const now = Date.now();
          // 防止单帧 detectFace 偶发丢回调导致 inFlight 永久锁死
          if (inFlight && now - lastFeedAt > 1200) inFlight = false;
          if (inFlight || now - lastFeedAt < 120) return;
          inFlight = true;
          lastFeedAt = now;
          latestFrame = frame;
          try {
            session.detectFace({
              frameBuffer: frame.data,
              width: frame.width,
              height: frame.height,
              scoreThreshold: 0.5,
              sourceType: 1,
              modelMode: 1,
            });
          } catch {
            inFlight = false;
            finish('fallback');
          }
        });
        listener.start();
      } catch {
        finish('fallback');
      }
    });
  });

  if (vkOutcome === 'fallback') return null;
  if (vkOutcome !== 'done') throw apiError('VK_CAPTURE', vkOutcome.error, 0);
  if (!cb.alive()) throw apiError('CAPTURE_ABORTED', '拍摄已中断', 0);

  // 立刻切到核对阶段并卸载摄像头，再分帧让出主线程做纯内存 JPEG 编码
  cb.onEncoding();
  const frames: FaceChallengeFrame[] = [];
  for (let i = 0; i < captured.length; i++) {
    await wait(0);
    if (!cb.alive()) throw apiError('CAPTURE_ABORTED', '拍摄已中断', 0);
    const item = captured[i]!;
    const data = encodeRgbaToBase64(item.rgba, item.width, item.height);
    frames.push({ step: item.step, data });
  }
  return frames;
}

/**
 * 增强定时抓拍（降级引擎）：
 *   · 先按脚本只调 takePhoto 留住临时路径（单帧异常自动补拍 1 次），绝不在拍摄过程中做压缩读盘，保持节奏稳定；
 *   · 全部拍完切到「正在核对」阶段后再统一压缩编码并清理临时文件。
 */
async function runEnrollTimer(camera: WechatMiniprogram.CameraContext, actions: readonly LivenessAction[], cb: EnrollCaptureCallbacks): Promise<FaceChallengeFrame[]> {
  const script = captureScript('enroll', actions);
  const rawFrames: Array<{ step: FaceChallengeFrame['step']; path: string }> = [];
  const totalSteps = actions.length + 2;
  let stepIndex = 0;

  try {
    for (let i = 0; i < script.length; i++) {
      const s = script[i]!;
      if (s.say) {
        let direction: VkGuideDirection = 'front';
        let voice: VoiceKey = 'front';
        let hint = '请把脸移到圆框正中，保持光线充足';
        if (s.say.indexOf('左') >= 0) {
          direction = 'left';
          voice = 'left';
          hint = '请按箭头方向慢慢转一点头';
          stepIndex = actions.indexOf('left') + 1;
        } else if (s.say.indexOf('右') >= 0) {
          direction = 'right';
          voice = 'right';
          hint = '请按箭头方向慢慢转一点头';
          stepIndex = actions.indexOf('right') + 1;
        } else if (s.say.indexOf('再正对') >= 0) {
          direction = 'front';
          voice = 'back';
          hint = '转回正面，稳住一下就完成了';
          stepIndex = totalSteps - 1;
        } else {
          stepIndex = 0;
        }
        cb.onGuide({
          mode: 'timer',
          stepIndex,
          totalSteps,
          direction,
          title: s.say,
          hint,
          aligned: true,
          progress: Math.min(95, Math.round(((stepIndex + 0.4) / totalSteps) * 100)),
        });
        cb.onVoice(voice);
      }
      await wait(s.waitMs);
      if (!cb.alive()) throw apiError('CAPTURE_ABORTED', '拍摄已中断', 0);
      if (s.grab !== null) {
        const path = await takePhotoSafe(camera, cb.alive);
        rawFrames.push({ step: s.grab, path });
      }
    }
    if (!cb.alive()) throw apiError('CAPTURE_ABORTED', '拍摄已中断', 0);
    cb.onEncoding();
    const out: FaceChallengeFrame[] = [];
    for (let i = 0; i < rawFrames.length; i++) {
      if (!cb.alive()) throw apiError('CAPTURE_ABORTED', '拍摄已中断', 0);
      const item = rawFrames[i]!;
      out.push({ step: item.step, data: await compressPhotoToBase64(item.path) });
    }
    return out;
  } finally {
    unlinkQuiet(rawFrames.map((r) => r.path));
  }
}

/** 统一录入采集入口：优先走 VisionKit 实时跟拍，不可用时无缝降级到增强定时抓拍 */
export async function runEnrollCapture(camera: WechatMiniprogram.CameraContext, actions: readonly LivenessAction[], cb: EnrollCaptureCallbacks): Promise<EnrollCaptureResult> {
  const vkFrames = await runEnrollVk(camera, actions, cb);
  if (vkFrames && vkFrames.length >= 4) return { frames: vkFrames, mode: 'vk' };
  const timerFrames = await runEnrollTimer(camera, actions, cb);
  return { frames: timerFrames, mode: 'timer' };
}

/** 交帧判活体与质量：30 秒超时；若遇弱网超时，利用服务端按 challengeId 幂等自动重试 1 次，避免白拍 */
export async function submitChallengeFrames(
  challengeId: string,
  frames: readonly FaceChallengeFrame[],
  opts: { captureMode?: 'vk' | 'timer'; device?: string; retryDelayMs?: number } = {},
): Promise<FaceChallengeResult> {
  const body: Record<string, unknown> = { frames };
  if (opts.captureMode) body.captureMode = opts.captureMode;
  if (opts.device) body.device = opts.device;
  try {
    return await call<FaceChallengeResult>('POST', `/oa/face/challenge/${challengeId}/frames`, body, undefined, FACE_FRAMES_TIMEOUT_MS);
  } catch (e) {
    if (!isOffline(e)) throw e;
    await wait(opts.retryDelayMs ?? 1200);
    return call<FaceChallengeResult>('POST', `/oa/face/challenge/${challengeId}/frames`, body, undefined, FACE_FRAMES_TIMEOUT_MS);
  }
}
