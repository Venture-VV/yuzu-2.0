// 人脸 2.0 端侧实时引导状态机（方案 B · VisionKit wx.createVKSession）：
// 纯计算模块，不依赖 wx（tests/face-capture.test.ts 直接单测）：
//   · 端侧只负责实时检测人脸位置、距离和左右转头角度，在最合适的瞬间抓帧并给出中文反馈；
//   · 最终活体防伪、清晰度、亮度与特征比对仍完全由服务端裁决；
//   · 为兼容 iOS / 安卓不同机型的前置摄像头 yaw 方向差异与偶发右转 yaw 灵敏度滞后：
//     - 同时融合欧拉角 yaw 与 106 关键点鼻尖横向偏移；
//     - 动作 1 触发后锁定实际转头符号，动作 2 要求朝相反方向转出足够幅度（服务端双侧镜像自适配配合归类）。

import type { FaceChallengeFrame, LivenessAction } from '../../../src/shared/oa-face';
import type { VoiceKey } from './speech';

export interface VkFaceBox {
  /** 归一化左上角与宽高（0–1） */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface VkFaceSample {
  nowMs: number;
  faceCount: number;
  box?: VkFaceBox;
  /** 左右偏航角（度，正负视机型镜像可能相反） */
  yaw?: number;
  /** 抬头 / 低头角（度） */
  pitch?: number;
  /** 鼻尖相对双眼中点的横向偏移（归一化），作为 yaw 的几何兜底 */
  noseOffset?: number;
}

export interface VkAnchorRaw {
  origin?: { x: number; y: number };
  size?: { width: number; height: number };
  angle?: { pitch?: number; yaw?: number; roll?: number } | number[];
  yaw?: number;
  pitch?: number;
  points?: Array<{ x: number; y: number }>;
}

export type VkGuideDirection = 'front' | 'left' | 'right';

export interface VkStepOutput {
  /** 当前阶段（0..3，对应 1/4..4/4） */
  stepIndex: number;
  totalSteps: number;
  /** 当前方向指示（用于前端圆框状态和左右箭头动画） */
  direction: VkGuideDirection;
  /** 当前大标题（动作指令） */
  title: string;
  /** 实时微调提示（例如「请靠近一点」「保持正脸」） */
  hint: string;
  /** 人脸是否已对准圆框（用于圆框高亮绿环） */
  aligned: boolean;
  /** 整体进度（0–100） */
  progress: number;
  /** 本帧需要抓拍的 step 标识（null = 不抓） */
  capture: FaceChallengeFrame['step'] | null;
  /** 阶段切换时要播报的语音键（null = 本帧不播） */
  voice: VoiceKey | null;
  /** 全部 4 步已完成 */
  done: boolean;
  /** 阶段超时等需要中止并提示用户的错误 */
  error: string | null;
}

/** VisionKit 端侧实时引导阈值（单位：归一化坐标 / 角度 / 毫秒） */
export const VK_GUIDE = {
  minFaceW: 0.2,
  maxFaceW: 0.82,
  centerMinX: 0.22,
  centerMaxX: 0.78,
  centerMinY: 0.16,
  centerMaxY: 0.84,
  /** 正脸最大偏航角（度）与俯仰角（度） */
  frontMaxYaw: 13,
  frontMaxPitch: 22,
  /** 侧脸理想转头区间（度）：避开太小不过活体、也避开太大丢特征 */
  turnMinYaw: 14,
  turnMaxYaw: 42,
  /** 开头 / 结尾正脸稳住多久再抓（毫秒） */
  frontHoldMs: 320,
  endHoldMs: 220,
  /** 同一步连续抓帧的最小间隔（毫秒） */
  grabGapMs: 150,
  /** 每个动作要抓几帧、开头抓几帧择优 */
  startFrames: 2,
  actionFrames: 3,
  /** 停在某一步超过多久提示再多转一点 / 超过多久判超时 */
  nudgeAfterMs: 3500,
  stageTimeoutMs: 12000,
  /** 鼻尖归一化偏移换算等效角度的系数（0.2 约对应 14°） */
  noseToDeg: 70,
} as const;

const PROMPT_TITLES: Record<LivenessAction, string> = {
  left: '请慢慢向左转头',
  right: '请慢慢向右转头',
};

/** 从 VisionKit 原始 anchor 解析成统一归一化坐标与姿态样本（兼容不同基础库的字段形态） */
export function parseVkAnchor(anchors: readonly VkAnchorRaw[], frameWidth: number, frameHeight: number, nowMs: number): VkFaceSample {
  if (!anchors || anchors.length === 0) return { nowMs, faceCount: 0 };
  const fw = frameWidth > 0 ? frameWidth : 1;
  const fh = frameHeight > 0 ? frameHeight : 1;

  const toBox = (a: VkAnchorRaw): VkFaceBox | null => {
    if (!a.origin || !a.size) return null;
    const rawW = a.size.width;
    const rawH = a.size.height;
    if (!isFinite(rawW) || !isFinite(rawH) || rawW <= 0 || rawH <= 0) return null;
    const pixel = rawW > 1.5 || rawH > 1.5 || a.origin.x > 1.5 || a.origin.y > 1.5;
    return {
      x: pixel ? a.origin.x / fw : a.origin.x,
      y: pixel ? a.origin.y / fh : a.origin.y,
      w: pixel ? rawW / fw : rawW,
      h: pixel ? rawH / fh : rawH,
    };
  };

  // 取最大的那张主脸，同时过滤宽不到主脸 0.75 倍的远景背景小脸
  const parsed: Array<{ raw: VkAnchorRaw; box: VkFaceBox }> = [];
  for (let i = 0; i < anchors.length; i++) {
    const b = toBox(anchors[i]!);
    if (b) parsed.push({ raw: anchors[i]!, box: b });
  }
  if (parsed.length === 0) return { nowMs, faceCount: 0 };
  parsed.sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
  const main = parsed[0]!;
  let frontCount = 1;
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i]!.box.w >= main.box.w * 0.75) frontCount += 1;
  }

  let yaw: number | undefined;
  let pitch: number | undefined;
  const ang = main.raw.angle;
  if (Array.isArray(ang)) {
    if (typeof ang[0] === 'number' && isFinite(ang[0])) pitch = ang[0];
    if (typeof ang[1] === 'number' && isFinite(ang[1])) yaw = ang[1];
  } else if (ang && typeof ang === 'object') {
    if (typeof ang.yaw === 'number' && isFinite(ang.yaw)) yaw = ang.yaw;
    if (typeof ang.pitch === 'number' && isFinite(ang.pitch)) pitch = ang.pitch;
  }
  if (yaw === undefined && typeof main.raw.yaw === 'number' && isFinite(main.raw.yaw)) yaw = main.raw.yaw;
  if (pitch === undefined && typeof main.raw.pitch === 'number' && isFinite(main.raw.pitch)) pitch = main.raw.pitch;

  // 106 关键点几何兜底：46 为鼻尖，74 / 77 为双眼瞳孔中心（若存在）
  let noseOffset: number | undefined;
  const pts = main.raw.points;
  if (pts && pts.length >= 78) {
    const nose = pts[46];
    const e0 = pts[74];
    const e1 = pts[77];
    if (nose && e0 && e1) {
      const eyeDist = Math.abs(e1.x - e0.x);
      if (eyeDist > 0.001) {
        const eyeMidX = (e0.x + e1.x) / 2;
        noseOffset = (nose.x - eyeMidX) / eyeDist;
      }
    }
  }

  return { nowMs, faceCount: frontCount, box: main.box, yaw, pitch, noseOffset };
}

type InternalStage = 'front' | 'action' | 'end' | 'done';

/**
 * VisionKit 实时跟拍状态机：
 *   front（正脸稳住抓 start） → action[0]（转到理想角抓 3 帧） → action[1]（反方向转到理想角抓 3 帧） → end（回正稳住抓 end）
 */
export class VkEnrollTracker {
  private readonly actions: readonly LivenessAction[];
  private stage: InternalStage = 'front';
  private actionIndex = 0;
  private stageStartMs = -1;
  private holdStartMs = -1;
  private lastGrabMs = -1;
  private grabbedInStage = 0;
  private baseYaw = 0;
  private baseNose = 0;
  private hasBaseNose = false;
  private firstTurnSign = 0;
  private announcedKey = '';

  constructor(actions: readonly LivenessAction[]) {
    this.actions = actions;
  }

  /** 刚进入拍摄时的初始展示（第 1 步：请正对镜头） */
  initialView(): VkStepOutput {
    this.announcedKey = 'front';
    return {
      stepIndex: 0,
      totalSteps: this.actions.length + 2,
      direction: 'front',
      title: '请正对镜头',
      hint: '把脸移到圆框正中，保持光线充足',
      aligned: false,
      progress: 8,
      capture: null,
      voice: 'front',
      done: false,
      error: null,
    };
  }

  private stageMeta(): { stepIndex: number; direction: VkGuideDirection; title: string; voiceKey: VoiceKey } {
    if (this.stage === 'front') return { stepIndex: 0, direction: 'front', title: '请正对镜头', voiceKey: 'front' };
    if (this.stage === 'action') {
      const act = this.actions[this.actionIndex]!;
      return { stepIndex: this.actionIndex + 1, direction: act, title: PROMPT_TITLES[act], voiceKey: act };
    }
    return { stepIndex: this.actions.length + 1, direction: 'front', title: '请再正对镜头', voiceKey: 'back' };
  }

  private nextVoice(key: VoiceKey): VoiceKey | null {
    const tag = `${this.stage}:${this.actionIndex}:${key}`;
    if (this.announcedKey === tag) return null;
    this.announcedKey = tag;
    return key;
  }

  private currentProgress(): number {
    const total = this.actions.length + 2;
    if (this.stage === 'done') return 100;
    const step = this.stage === 'front' ? 0 : this.stage === 'action' ? this.actionIndex + 1 : this.actions.length + 1;
    const base = Math.round((step / total) * 90) + 8;
    return Math.min(95, base);
  }

  private enterStage(next: InternalStage, nowMs: number, actionIdx = this.actionIndex): void {
    this.stage = next;
    this.actionIndex = actionIdx;
    this.stageStartMs = nowMs;
    this.holdStartMs = -1;
    this.grabbedInStage = 0;
  }

  /** 推入一帧 VisionKit 检测样本，返回前端引导文案与抓帧指令 */
  step(s: VkFaceSample): VkStepOutput {
    const totalSteps = this.actions.length + 2;
    if (this.stageStartMs < 0) this.stageStartMs = s.nowMs;

    if (this.stage === 'done') {
      return {
        stepIndex: totalSteps - 1,
        totalSteps,
        direction: 'front',
        title: '拍摄完成',
        hint: '正在核对并自动提交审核…',
        aligned: true,
        progress: 100,
        capture: null,
        voice: null,
        done: true,
        error: null,
      };
    }

    const meta = this.stageMeta();
    const voice = this.nextVoice(meta.voiceKey);

    if (s.nowMs - this.stageStartMs > VK_GUIDE.stageTimeoutMs) {
      const msg =
        this.stage === 'front'
          ? '一直没看清正脸，请保证光线充足、把脸对准圆框后重试'
          : this.stage === 'action'
            ? '超时未检测到转头动作，请按箭头方向慢慢转头后再试'
            : '最后未回到正脸，请结束时正对镜头稳住一下';
      return {
        stepIndex: meta.stepIndex,
        totalSteps,
        direction: meta.direction,
        title: meta.title,
        hint: msg,
        aligned: false,
        progress: this.currentProgress(),
        capture: null,
        voice: null,
        done: false,
        error: msg,
      };
    }

    // 基础脸部存在与构图检查
    if (s.faceCount === 0 || !s.box) {
      this.holdStartMs = -1;
      return {
        stepIndex: meta.stepIndex,
        totalSteps,
        direction: meta.direction,
        title: meta.title,
        hint: this.stage === 'action' ? '转得太大了，请稍微回正让脸留在圆框里' : '请把脸移到圆框内',
        aligned: false,
        progress: this.currentProgress(),
        capture: null,
        voice,
        done: false,
        error: null,
      };
    }
    if (s.faceCount > 1) {
      this.holdStartMs = -1;
      return {
        stepIndex: meta.stepIndex,
        totalSteps,
        direction: meta.direction,
        title: meta.title,
        hint: '画面里不止一个人，请换个背后没人的地方',
        aligned: false,
        progress: this.currentProgress(),
        capture: null,
        voice,
        done: false,
        error: null,
      };
    }

    const cx = s.box.x + s.box.w / 2;
    const cy = s.box.y + s.box.h / 2;
    if (s.box.w < VK_GUIDE.minFaceW) {
      this.holdStartMs = -1;
      return {
        stepIndex: meta.stepIndex,
        totalSteps,
        direction: meta.direction,
        title: meta.title,
        hint: '请再靠近一点，让脸填满圆框',
        aligned: false,
        progress: this.currentProgress(),
        capture: null,
        voice,
        done: false,
        error: null,
      };
    }
    if (s.box.w > VK_GUIDE.maxFaceW) {
      this.holdStartMs = -1;
      return {
        stepIndex: meta.stepIndex,
        totalSteps,
        direction: meta.direction,
        title: meta.title,
        hint: '离得太近了，手机稍微拿远一点',
        aligned: false,
        progress: this.currentProgress(),
        capture: null,
        voice,
        done: false,
        error: null,
      };
    }
    if (cx < VK_GUIDE.centerMinX || cx > VK_GUIDE.centerMaxX || cy < VK_GUIDE.centerMinY || cy > VK_GUIDE.centerMaxY) {
      this.holdStartMs = -1;
      return {
        stepIndex: meta.stepIndex,
        totalSteps,
        direction: meta.direction,
        title: meta.title,
        hint: '请把脸移到圆框正中',
        aligned: false,
        progress: this.currentProgress(),
        capture: null,
        voice,
        done: false,
        error: null,
      };
    }

    const yaw = s.yaw ?? 0;
    const pitch = s.pitch ?? 0;

    // ── 阶段 1：开头正脸 ──
    if (this.stage === 'front') {
      if (Math.abs(yaw) > VK_GUIDE.frontMaxYaw || Math.abs(pitch) > VK_GUIDE.frontMaxPitch) {
        this.holdStartMs = -1;
        return {
          stepIndex: meta.stepIndex,
          totalSteps,
          direction: meta.direction,
          title: meta.title,
          hint: Math.abs(pitch) > VK_GUIDE.frontMaxPitch ? '请平视镜头，不要低头或抬头' : '请正对镜头，不要侧脸',
          aligned: false,
          progress: this.currentProgress(),
          capture: null,
          voice,
          done: false,
          error: null,
        };
      }
      if (this.holdStartMs < 0) this.holdStartMs = s.nowMs;
      const held = s.nowMs - this.holdStartMs;
      if (held < VK_GUIDE.frontHoldMs) {
        return {
          stepIndex: meta.stepIndex,
          totalSteps,
          direction: meta.direction,
          title: meta.title,
          hint: '很好，请保持正脸不动…',
          aligned: true,
          progress: this.currentProgress(),
          capture: null,
          voice,
          done: false,
          error: null,
        };
      }
      if (this.grabbedInStage > 0 && s.nowMs - this.lastGrabMs < VK_GUIDE.grabGapMs) {
        return {
          stepIndex: meta.stepIndex,
          totalSteps,
          direction: meta.direction,
          title: meta.title,
          hint: '正在采集正脸，请保持…',
          aligned: true,
          progress: this.currentProgress(),
          capture: null,
          voice,
          done: false,
          error: null,
        };
      }
      // 记录正脸基准角并抓拍 start
      if (this.grabbedInStage === 0) {
        this.baseYaw = yaw;
        if (s.noseOffset !== undefined) {
          this.baseNose = s.noseOffset;
          this.hasBaseNose = true;
        }
      }
      this.grabbedInStage += 1;
      this.lastGrabMs = s.nowMs;
      if (this.grabbedInStage >= VK_GUIDE.startFrames) {
        if (this.actions.length > 0) this.enterStage('action', s.nowMs, 0);
        else this.enterStage('end', s.nowMs);
        const nextMeta = this.stageMeta();
        return {
          stepIndex: nextMeta.stepIndex,
          totalSteps,
          direction: nextMeta.direction,
          title: nextMeta.title,
          hint: '请按箭头方向慢慢转头',
          aligned: true,
          progress: this.currentProgress(),
          capture: 'start',
          voice: this.nextVoice(nextMeta.voiceKey),
          done: false,
          error: null,
        };
      }
      return {
        stepIndex: meta.stepIndex,
        totalSteps,
        direction: meta.direction,
        title: meta.title,
        hint: '正在采集正脸，请保持…',
        aligned: true,
        progress: this.currentProgress(),
        capture: 'start',
        voice,
        done: false,
        error: null,
      };
    }

    // ── 阶段 2 & 3：左右转头动作 ──
    if (this.stage === 'action') {
      const yawDelta = yaw - this.baseYaw;
      const noseDeg = this.hasBaseNose && s.noseOffset !== undefined ? (s.noseOffset - this.baseNose) * VK_GUIDE.noseToDeg : 0;
      // 融合 yaw 与关键点等效角度（取绝对值较大者，保持方向符号）
      const signedTurn = Math.abs(noseDeg) > Math.abs(yawDelta) ? noseDeg : yawDelta;
      const mag = Math.abs(signedTurn);

      // 动作 2 要求与动作 1 相反方向
      if (this.actionIndex > 0 && this.firstTurnSign !== 0 && mag >= VK_GUIDE.turnMinYaw) {
        const curSign = signedTurn > 0 ? 1 : -1;
        if (curSign === this.firstTurnSign) {
          return {
            stepIndex: meta.stepIndex,
            totalSteps,
            direction: meta.direction,
            title: meta.title,
            hint: '请朝另一侧慢慢转头',
            aligned: false,
            progress: this.currentProgress(),
            capture: null,
            voice,
            done: false,
            error: null,
          };
        }
      }

      if (mag > VK_GUIDE.turnMaxYaw) {
        return {
          stepIndex: meta.stepIndex,
          totalSteps,
          direction: meta.direction,
          title: meta.title,
          hint: '转得太大了，稍微回正一点',
          aligned: false,
          progress: this.currentProgress(),
          capture: null,
          voice,
          done: false,
          error: null,
        };
      }

      if (mag < VK_GUIDE.turnMinYaw) {
        const slow = s.nowMs - this.stageStartMs >= VK_GUIDE.nudgeAfterMs;
        return {
          stepIndex: meta.stepIndex,
          totalSteps,
          direction: meta.direction,
          title: meta.title,
          hint: slow ? '请再稍微多转一点头' : '请按箭头方向慢慢转头',
          aligned: false,
          progress: this.currentProgress(),
          capture: null,
          voice,
          done: false,
          error: null,
        };
      }

      // 处于理想转头区间 [14°, 42°]！按最小间隔抓取 3 帧
      if (this.grabbedInStage > 0 && s.nowMs - this.lastGrabMs < VK_GUIDE.grabGapMs) {
        return {
          stepIndex: meta.stepIndex,
          totalSteps,
          direction: meta.direction,
          title: meta.title,
          hint: '角度刚刚好，稳住一下…',
          aligned: true,
          progress: this.currentProgress(),
          capture: null,
          voice,
          done: false,
          error: null,
        };
      }

      const captureStep = this.actionIndex;
      if (this.actionIndex === 0 && this.firstTurnSign === 0) {
        this.firstTurnSign = signedTurn >= 0 ? 1 : -1;
      }
      this.grabbedInStage += 1;
      this.lastGrabMs = s.nowMs;

      if (this.grabbedInStage >= VK_GUIDE.actionFrames) {
        const goingEnd = this.actionIndex + 1 >= this.actions.length;
        if (goingEnd) {
          this.enterStage('end', s.nowMs);
        } else {
          this.enterStage('action', s.nowMs, this.actionIndex + 1);
        }
        const nextMeta = this.stageMeta();
        return {
          stepIndex: nextMeta.stepIndex,
          totalSteps,
          direction: nextMeta.direction,
          title: nextMeta.title,
          hint: goingEnd ? '请慢慢转回正面，正对镜头' : '请按箭头方向慢慢转头',
          aligned: true,
          progress: this.currentProgress(),
          capture: captureStep,
          voice: this.nextVoice(nextMeta.voiceKey),
          done: false,
          error: null,
        };
      }

      return {
        stepIndex: meta.stepIndex,
        totalSteps,
        direction: meta.direction,
        title: meta.title,
        hint: '角度刚刚好，稳住一下…',
        aligned: true,
        progress: this.currentProgress(),
        capture: captureStep,
        voice,
        done: false,
        error: null,
      };
    }

    // ── 阶段 4：结尾回正 ──
    const backDelta = Math.abs(yaw - this.baseYaw);
    if (backDelta > VK_GUIDE.frontMaxYaw || Math.abs(pitch) > VK_GUIDE.frontMaxPitch) {
      this.holdStartMs = -1;
      return {
        stepIndex: meta.stepIndex,
        totalSteps,
        direction: meta.direction,
        title: meta.title,
        hint: '请转回正面，正对镜头',
        aligned: false,
        progress: this.currentProgress(),
        capture: null,
        voice,
        done: false,
        error: null,
      };
    }
    if (this.holdStartMs < 0) this.holdStartMs = s.nowMs;
    if (s.nowMs - this.holdStartMs < VK_GUIDE.endHoldMs) {
      return {
        stepIndex: meta.stepIndex,
        totalSteps,
        direction: meta.direction,
        title: meta.title,
        hint: '很好，正脸稳住一下就完成了…',
        aligned: true,
        progress: this.currentProgress(),
        capture: null,
        voice,
        done: false,
        error: null,
      };
    }

    this.enterStage('done', s.nowMs);
    return {
      stepIndex: totalSteps - 1,
      totalSteps,
      direction: 'front',
      title: '拍摄完成',
      hint: '正在核对并自动提交审核…',
      aligned: true,
      progress: 100,
      capture: 'end',
      voice: null,
      done: true,
      error: null,
    };
  }
}
