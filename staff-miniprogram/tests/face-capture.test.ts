// 人脸 2.0 采集、VisionKit 实时引导状态机、本地内置语音包与交帧超时查回测试

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LIVENESS_ACTION_PROMPTS as MAIN_PROMPTS, LIVENESS_CAPTURE as MAIN_CAPTURE } from '../../src/shared/oa-face';
import { clearToken, saveToken } from '../src/utils/api';
import {
  base64Bytes,
  captureScript,
  compressedWidthOf,
  downscaleRgba,
  encodeRgbaToBase64,
  FACE_FRAMES_TIMEOUT_MS,
  LIVENESS_ACTION_PROMPTS,
  LIVENESS_CAPTURE,
  runEnrollCapture,
  scriptPhrases,
  submitChallengeFrames,
} from '../src/utils/face-capture';
import { parseVkAnchor, VK_GUIDE, VkEnrollTracker } from '../src/utils/face-vk';
import { encodeRgbaToJpeg, uint8ToBase64 } from '../src/utils/jpeg';
import { VOICE_ASSETS, voiceAssetFor } from '../src/utils/speech';
import { installFakeWx } from './fake-wx';

const SRC = fileURLToPath(new URL('../src', import.meta.url));

describe('人脸拍摄与脚本常量', () => {
  it('照抄的提示与抓帧参数和主线一模一样', () => {
    expect(LIVENESS_ACTION_PROMPTS).toEqual(MAIN_PROMPTS);
    expect(LIVENESS_CAPTURE).toEqual(MAIN_CAPTURE);
  });

  it('录入：正对 1.8 秒抓 start → 每个动作 1.3 秒后抓 3 帧（间隔 0.35 秒）→ 再正对 1.5 秒抓 end', () => {
    const s = captureScript('enroll', ['right', 'left']);
    expect(s).toEqual([
      { say: '请正对镜头', waitMs: 1800, grab: 'start' },
      { say: '请慢慢向右转头', waitMs: 1300, grab: 0 },
      { say: '', waitMs: 350, grab: 0 },
      { say: '', waitMs: 350, grab: 0 },
      { say: '请慢慢向左转头', waitMs: 1300, grab: 1 },
      { say: '', waitMs: 350, grab: 1 },
      { say: '', waitMs: 350, grab: 1 },
      { say: '请再正对镜头', waitMs: 1500, grab: 'end' },
    ]);
    expect(s.filter((x) => x.grab !== null)).toHaveLength(8);
  });

  it('刷脸打卡：不转头，正对 0.9 秒抓 start、0.5 秒后抓 end', () => {
    expect(captureScript('punch', [])).toEqual([
      { say: '请正对镜头', waitMs: 900, grab: 'start' },
      { say: '', waitMs: 500, grab: 'end' },
    ]);
  });

  it('提示句与本地语音包映射齐全，6 个 m4a 音频均存在且为合法 MP4/M4A 封装，去掉了 WechatSI 插件依赖', () => {
    expect(scriptPhrases('enroll', ['left', 'right'])).toEqual(['请正对镜头', '请慢慢向左转头', '请慢慢向右转头', '请再正对镜头', '录好了', '没录好，请再来一次']);
    expect(scriptPhrases('punch', [])).toEqual(['请正对镜头']);
    let totalBytes = 0;
    for (const [key, rel] of Object.entries(VOICE_ASSETS)) {
      expect(voiceAssetFor(key)).toBe(rel);
      const full = join(SRC, rel.replace(/^\//, ''));
      expect(existsSync(full), rel).toBe(true);
      const buf = readFileSync(full);
      expect(buf.subarray(4, 8).toString('ascii'), `${rel} ftyp`).toBe('ftyp');
      expect(statSync(full).size, `${rel} size`).toBeLessThan(40 * 1024);
      totalBytes += statSync(full).size;
    }
    expect(totalBytes).toBeLessThan(150 * 1024);
    expect(voiceAssetFor('请正对镜头')).toBe('/assets/voice/front.m4a');
    expect(voiceAssetFor('人脸录入成功，已提交人事审核')).toBe('/assets/voice/ok.m4a');
    expect(voiceAssetFor('人脸录入失败，请重新尝试')).toBe('/assets/voice/fail.m4a');
    const appJson = JSON.parse(readFileSync(join(SRC, 'app.json'), 'utf8')) as { plugins?: Record<string, unknown> };
    expect(appJson.plugins?.WechatSI).toBeUndefined();
  });

  it('长边压到 640，本来就小的不放大；RGBA 缩放同样保长边 640', () => {
    expect(compressedWidthOf(1080, 1440)).toBe(480);
    expect(compressedWidthOf(1920, 1080)).toBe(640);
    expect(compressedWidthOf(480, 640)).toBe(480);
    expect(compressedWidthOf(320, 240)).toBe(320);
    const small = new Uint8ClampedArray(320 * 240 * 4);
    expect(downscaleRgba(small, 320, 240, 640)).toEqual({ width: 320, height: 240, data: small });
    const big = new Uint8ClampedArray(1280 * 960 * 4).fill(128);
    const scaled = downscaleRgba(big, 1280, 960, 640);
    expect([scaled.width, scaled.height, scaled.data.length]).toEqual([640, 480, 640 * 480 * 4]);
  });

  it('base64 的字节数', () => {
    expect(base64Bytes('YWJj')).toBe(3);
    expect(base64Bytes('YWI=')).toBe(2);
    expect(base64Bytes('YQ==')).toBe(1);
  });

  it('纯 TS Baseline JPEG 编码：不碰 Canvas / 临时文件，生成合法 JFIF 且支持非 16 倍数宽高', () => {
    for (const [w, h] of [
      [17, 13],
      [480, 640],
    ] as const) {
      const rgba = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = (y * w + x) * 4;
          rgba[p] = (x * 5) & 255;
          rgba[p + 1] = (y * 3) & 255;
          rgba[p + 2] = ((x + y) * 2) & 255;
          rgba[p + 3] = 255;
        }
      }
      const bytes = encodeRgbaToJpeg(rgba, w, h, 80);
      // SOI + APP0 (JFIF) + EOI
      expect(bytes[0]).toBe(0xff);
      expect(bytes[1]).toBe(0xd8);
      expect(bytes[2]).toBe(0xff);
      expect(bytes[3]).toBe(0xe0);
      expect(String.fromCharCode(bytes[6]!, bytes[7]!, bytes[8]!, bytes[9]!, bytes[10]!)).toBe('JFIF\0');
      expect(bytes[bytes.length - 2]).toBe(0xff);
      expect(bytes[bytes.length - 1]).toBe(0xd9);
      expect(bytes.byteLength).toBeLessThan(LIVENESS_CAPTURE.maxFrameBytes);

      const b64 = encodeRgbaToBase64(rgba, w, h);
      expect(base64Bytes(b64)).toBe(bytes.byteLength);
      expect(uint8ToBase64(bytes)).toBe(b64);
    }
  });
});

describe('VisionKit 端到端采集与纯内存编码（不依赖离屏 Canvas）', () => {
  it('4 步拍完后立刻触发 onEncoding 并输出合法 JPEG 帧，全程不调用 canvasToTempFilePath', async () => {
    installFakeWx();
    const wxObj = (globalThis as unknown as { wx: Record<string, unknown> }).wx;
    let canvasExportCalls = 0;
    wxObj.getDeviceInfo = () => ({ platform: 'ios', brand: 'iPhone', model: 'iPhone 16', system: 'iOS 18' });
    wxObj.canIUse = () => true;
    wxObj.canvasToTempFilePath = () => {
      canvasExportCalls += 1;
    };

    // 模拟 4 步 VisionKit 实时跟拍所需的锚点序列
    let onAnchors: ((anchors: unknown[]) => void) | null = null;
    let fakeNow = 10000;
    const origNow = Date.now;
    Date.now = () => fakeNow;

    const seq: Array<{ dt: number; yaw: number }> = [
      { dt: 0, yaw: 0 },
      { dt: 400, yaw: 0 }, // start #1
      { dt: 200, yaw: 0 }, // start #2 -> action 0
      { dt: 200, yaw: 22 }, // action 0 #1
      { dt: 200, yaw: 23 }, // action 0 #2
      { dt: 200, yaw: 22 }, // action 0 #3 -> action 1
      { dt: 200, yaw: -22 }, // action 1 #1
      { dt: 200, yaw: -23 }, // action 1 #2
      { dt: 200, yaw: -22 }, // action 1 #3 -> end
      { dt: 200, yaw: 0 },
      { dt: 300, yaw: 0 }, // end -> done
    ];
    let stepIdx = 0;
    let frameCb: ((frame: { width: number; height: number; data: ArrayBuffer }) => void) | null = null;
    let feedTimer: ReturnType<typeof setInterval> | null = null;

    wxObj.createVKSession = () => ({
      on: (ev: string, cb: (anchors: unknown[]) => void) => {
        if (ev === 'updateAnchors') onAnchors = cb;
      },
      start: (cb: (errno: unknown) => void) => cb(0),
      stop: () => {
        if (feedTimer) clearInterval(feedTimer);
      },
      destroy: () => {
        if (feedTimer) clearInterval(feedTimer);
      },
      detectFace: () => {
        const cur = seq[stepIdx++];
        if (!cur || !onAnchors) return;
        fakeNow += cur.dt;
        onAnchors([{ origin: { x: 0.28, y: 0.24 }, size: { width: 0.44, height: 0.48 }, angle: { yaw: cur.yaw, pitch: 0 } }]);
      },
    });

    const sampleRgba = new Uint8ClampedArray(64 * 80 * 4).fill(180);
    const fakeCamera = {
      onCameraFrame: (cb: (frame: { width: number; height: number; data: ArrayBuffer }) => void) => {
        frameCb = cb;
        return {
          start: () => {
            feedTimer = setInterval(() => {
              fakeNow += 150;
              if (frameCb) frameCb({ width: 64, height: 80, data: sampleRgba.buffer });
            }, 5);
          },
          stop: () => {
            if (feedTimer) clearInterval(feedTimer);
          },
        };
      },
    } as unknown as WechatMiniprogram.CameraContext;

    let encodingCalled = false;
    try {
      const res = await runEnrollCapture(fakeCamera, ['left', 'right'], {
        alive: () => true,
        onGuide: () => {},
        onVoice: () => {},
        onEncoding: () => {
          encodingCalled = true;
        },
      });
      expect(res.mode).toBe('vk');
      expect(encodingCalled).toBe(true);
      expect(canvasExportCalls).toBe(0);
      expect(res.frames.length).toBe(9);
      for (const f of res.frames) {
        const raw = Buffer.from(f.data, 'base64');
        expect(raw[0]).toBe(0xff);
        expect(raw[1]).toBe(0xd8);
        expect(raw[raw.length - 2]).toBe(0xff);
        expect(raw[raw.length - 1]).toBe(0xd9);
      }
    } finally {
      if (feedTimer) clearInterval(feedTimer);
      Date.now = origNow;
    }
  });
});

describe('VisionKit 实时人脸引导（face-vk.ts）', () => {
  const centeredBox = { x: 0.28, y: 0.24, w: 0.44, h: 0.48 };

  it('parseVkAnchor：兼容归一化与像素坐标、对象与数组欧拉角，并过滤远景背景小脸', () => {
    const norm = parseVkAnchor(
      [
        { origin: { x: 0.3, y: 0.2 }, size: { width: 0.4, height: 0.5 }, angle: { yaw: 18, pitch: -4, roll: 1 } },
        // 远景小脸（宽 0.1 < 0.4 * 0.75）：不算多人
        { origin: { x: 0.05, y: 0.1 }, size: { width: 0.1, height: 0.12 }, angle: { yaw: 0, pitch: 0 } },
      ],
      480,
      640,
      1000,
    );
    expect(norm).toMatchObject({ faceCount: 1, yaw: 18, pitch: -4, box: { x: 0.3, y: 0.2, w: 0.4, h: 0.5 } });

    const px = parseVkAnchor(
      [
        { origin: { x: 120, y: 160 }, size: { width: 240, height: 320 }, angle: [5, -22, 0] },
        // 近景并排另一人（宽 200 >= 240 * 0.75）：算多人
        { origin: { x: 20, y: 160 }, size: { width: 200, height: 260 }, angle: [0, 0, 0] },
      ],
      480,
      640,
      2000,
    );
    expect(px.faceCount).toBe(2);
    expect(px.yaw).toBe(-22);
    expect(px.pitch).toBe(5);
    expect(px.box!.w).toBeCloseTo(0.5, 4);
  });

  it('VkEnrollTracker：完整 4 步实时跟拍（正脸稳住 → 转头 1 → 反方向转头 2 → 回正完成）', () => {
    const tracker = new VkEnrollTracker(['left', 'right']);
    expect(tracker.initialView()).toMatchObject({ stepIndex: 0, totalSteps: 4, direction: 'front', voice: 'front' });

    // 距离太远提示靠近
    expect(tracker.step({ nowMs: 100, faceCount: 1, box: { x: 0.4, y: 0.4, w: 0.12, h: 0.15 }, yaw: 0, pitch: 0 }).hint).toContain('靠近');
    // 正脸稳住到 frontHoldMs 以上，抓满 2 帧 start 后切到第 2 步
    expect(tracker.step({ nowMs: 200, faceCount: 1, box: centeredBox, yaw: 1, pitch: 0 }).capture).toBeNull();
    const s1 = tracker.step({ nowMs: 600, faceCount: 1, box: centeredBox, yaw: 1, pitch: 0 });
    expect(s1.capture).toBe('start');
    const s2 = tracker.step({ nowMs: 800, faceCount: 1, box: centeredBox, yaw: 0, pitch: 0 });
    expect(s2).toMatchObject({ capture: 'start', stepIndex: 1, direction: 'left', voice: 'left' });

    // 动作 0：角度太大提示回正
    expect(tracker.step({ nowMs: 1000, faceCount: 1, box: centeredBox, yaw: 50, pitch: 0 }).hint).toContain('太大');
    // 动作 0：转到 22° 连续抓 3 帧切到动作 1
    expect(tracker.step({ nowMs: 1200, faceCount: 1, box: centeredBox, yaw: 22, pitch: 0 }).capture).toBe(0);
    expect(tracker.step({ nowMs: 1400, faceCount: 1, box: centeredBox, yaw: 24, pitch: 0 }).capture).toBe(0);
    const a0Done = tracker.step({ nowMs: 1600, faceCount: 1, box: centeredBox, yaw: 23, pitch: 0 });
    expect(a0Done).toMatchObject({ capture: 0, stepIndex: 2, direction: 'right', voice: 'right' });

    // 动作 1：若仍朝动作 0 同侧转，提示换另一侧
    const sameSide = tracker.step({ nowMs: 1800, faceCount: 1, box: centeredBox, yaw: 22, pitch: 0 });
    expect(sameSide.capture).toBeNull();
    expect(sameSide.hint).toContain('另一侧');
    // 动作 1：反向转到 -21° 连续抓 3 帧切到回正
    expect(tracker.step({ nowMs: 2000, faceCount: 1, box: centeredBox, yaw: -21, pitch: 0 }).capture).toBe(1);
    expect(tracker.step({ nowMs: 2200, faceCount: 1, box: centeredBox, yaw: -23, pitch: 0 }).capture).toBe(1);
    const a1Done = tracker.step({ nowMs: 2400, faceCount: 1, box: centeredBox, yaw: -22, pitch: 0 });
    expect(a1Done).toMatchObject({ capture: 1, stepIndex: 3, direction: 'front', voice: 'back' });

    // 阶段 4：回正稳住 endHoldMs 后抓 end 并结束
    expect(tracker.step({ nowMs: 2600, faceCount: 1, box: centeredBox, yaw: 2, pitch: 0 }).done).toBe(false);
    const fin = tracker.step({ nowMs: 2900, faceCount: 1, box: centeredBox, yaw: 1, pitch: 0 });
    expect(fin).toMatchObject({ capture: 'end', done: true, progress: 100 });
  });

  it('VkEnrollTracker：单步超时返回清晰中文错误', () => {
    const tracker = new VkEnrollTracker(['left', 'right']);
    tracker.initialView();
    tracker.step({ nowMs: 0, faceCount: 0 });
    const out = tracker.step({ nowMs: VK_GUIDE.stageTimeoutMs + 50, faceCount: 0 });
    expect(out.error).toContain('光线充足');
  });
});

describe('交帧接口（submitChallengeFrames）', () => {
  it('使用 30 秒超时、带 captureMode/device，并在弱网失败时按原 challengeId 幂等重试一次', async () => {
    const fake = installFakeWx();
    clearToken();
    saveToken('tok-face'.padEnd(40, 'x'), 9);
    fake.reply({ status: 0, fail: true }, { status: 200, data: { id: 'ch-1', faceResult: 'pass', liveness: 'pass', blocked: false, message: '录好了' } });
    const res = await submitChallengeFrames(
      'ch-1',
      [
        { step: 'start', data: 'abc' },
        { step: 'end', data: 'def' },
      ],
      {
        captureMode: 'vk',
        device: 'staffmp iPhone',
        retryDelayMs: 0,
      },
    );
    expect(res).toMatchObject({ id: 'ch-1', blocked: false });
    expect(fake.sent).toHaveLength(2);
    expect(fake.sent[0]!.timeout).toBe(FACE_FRAMES_TIMEOUT_MS);
    expect(fake.sent[0]!.url).toContain('/oa/face/challenge/ch-1/frames');
    expect(fake.sent[1]!.url).toContain('/oa/face/challenge/ch-1/frames');
    expect(fake.sent[0]!.data).toMatchObject({ captureMode: 'vk', device: 'staffmp iPhone' });
  });
});
