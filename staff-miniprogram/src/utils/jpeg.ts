// 纯 TypeScript 标准 Baseline JPEG 编码器（ITU-T T.81，YCbCr 4:2:0 + 快速 AAN 8×8 DCT + 标准 Annex K 哈夫曼表）：
// 专为人脸 2.0 VisionKit 抓拍帧（RGBA Uint8ClampedArray）设计，完全绕开 iOS 微信离屏 <canvas type="2d">
// 调用 wx.canvasToTempFilePath 偶发/必现「不走 success 也不走 fail」永久卡死的系统坑：
//   · 零外部依赖、零 DOM/Canvas 依赖、零临时文件写盘；
//   · 输出标准 JFIF Baseline JPEG，与服务端 jpeg-js 解码器完全兼容；
//   · 480×640 单帧约 25–45 KB、编码耗时毫秒级，天然满足人脸 2.0 200 KB 单帧上限。

const ZIGZAG = new Uint8Array([
  0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18, 24, 31, 40, 44, 53, 10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21, 34, 37, 47,
  50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63,
]);

const STD_Y_QT = new Uint8Array([
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
]);

const STD_UV_QT = new Uint8Array([
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
]);

const AASF = new Float32Array([1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379]);

const STD_DC_Y_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const STD_DC_Y_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const STD_AC_Y_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125];
const STD_AC_Y_VALS = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24,
  0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53,
  0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93,
  0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9,
  0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
];

const STD_DC_UV_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const STD_DC_UV_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const STD_AC_UV_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119];
const STD_AC_UV_VALS = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15,
  0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a,
  0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a,
  0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7,
  0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
];

interface HuffmanTable {
  codes: Uint16Array;
  lens: Uint8Array;
}

function buildHuffmanTable(bits: readonly number[], vals: readonly number[]): HuffmanTable {
  const codes = new Uint16Array(256);
  const lens = new Uint8Array(256);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    const count = bits[len - 1]!;
    for (let i = 0; i < count; i++) {
      const sym = vals[k++]!;
      codes[sym] = code;
      lens[sym] = len;
      code += 1;
    }
    code <<= 1;
  }
  return { codes, lens };
}

const HUFF_Y_DC = buildHuffmanTable(STD_DC_Y_BITS, STD_DC_Y_VALS);
const HUFF_Y_AC = buildHuffmanTable(STD_AC_Y_BITS, STD_AC_Y_VALS);
const HUFF_UV_DC = buildHuffmanTable(STD_DC_UV_BITS, STD_DC_UV_VALS);
const HUFF_UV_AC = buildHuffmanTable(STD_AC_UV_BITS, STD_AC_UV_VALS);

// 预计算定点数 RGB → YCbCr 查找表（<< 16，避免逐像素浮点乘法）
const RGB_Y_R = new Int32Array(256);
const RGB_Y_G = new Int32Array(256);
const RGB_Y_B = new Int32Array(256);
const RGB_CB_R = new Int32Array(256);
const RGB_CB_G = new Int32Array(256);
const RGB_CB_B = new Int32Array(256);
const RGB_CR_R = new Int32Array(256);
const RGB_CR_G = new Int32Array(256);
const RGB_CR_B = new Int32Array(256);

for (let i = 0; i < 256; i++) {
  RGB_Y_R[i] = Math.round(0.299 * 65536) * i;
  RGB_Y_G[i] = Math.round(0.587 * 65536) * i;
  RGB_Y_B[i] = Math.round(0.114 * 65536) * i;
  RGB_CB_R[i] = Math.round(-0.168736 * 65536) * i;
  RGB_CB_G[i] = Math.round(-0.331264 * 65536) * i;
  RGB_CB_B[i] = Math.round(0.5 * 65536) * i;
  RGB_CR_R[i] = Math.round(0.5 * 65536) * i;
  RGB_CR_G[i] = Math.round(-0.418688 * 65536) * i;
  RGB_CR_B[i] = Math.round(-0.081312 * 65536) * i;
}

function buildQuantTables(quality: number): { yQt: Uint8Array; uvQt: Uint8Array; fdtblY: Float32Array; fdtblUV: Float32Array } {
  const q = Math.max(1, Math.min(100, Math.round(quality)));
  const sf = q < 50 ? Math.floor(5000 / q) : 200 - q * 2;
  const yQt = new Uint8Array(64);
  const uvQt = new Uint8Array(64);
  const fdtblY = new Float32Array(64);
  const fdtblUV = new Float32Array(64);

  for (let i = 0; i < 64; i++) {
    const yv = Math.max(1, Math.min(255, Math.floor((STD_Y_QT[i]! * sf + 50) / 100)));
    const uvv = Math.max(1, Math.min(255, Math.floor((STD_UV_QT[i]! * sf + 50) / 100)));
    const zz = ZIGZAG[i]!;
    yQt[zz] = yv;
    uvQt[zz] = uvv;
    const row = i >> 3;
    const col = i & 7;
    const scale = AASF[row]! * AASF[col]! * 8;
    fdtblY[i] = 1 / (yv * scale);
    fdtblUV[i] = 1 / (uvv * scale);
  }
  return { yQt, uvQt, fdtblY, fdtblUV };
}

function bitSize(absVal: number): number {
  let n = 0;
  let v = absVal;
  while (v > 0) {
    n += 1;
    v >>= 1;
  }
  return n;
}

/** AAN 快速 8×8 二维前向 DCT + 量化并输出到 ZigZag 顺序的 Int32Array(64) */
function fdctQuant(data: Float32Array, fdtbl: Float32Array, outDu: Int32Array): void {
  // 行一维 DCT
  for (let r = 0; r < 64; r += 8) {
    const d0 = data[r]!;
    const d1 = data[r + 1]!;
    const d2 = data[r + 2]!;
    const d3 = data[r + 3]!;
    const d4 = data[r + 4]!;
    const d5 = data[r + 5]!;
    const d6 = data[r + 6]!;
    const d7 = data[r + 7]!;

    const t0 = d0 + d7;
    const t7 = d0 - d7;
    const t1 = d1 + d6;
    const t6 = d1 - d6;
    const t2 = d2 + d5;
    const t5 = d2 - d5;
    const t3 = d3 + d4;
    const t4 = d3 - d4;

    const t10 = t0 + t3;
    const t13 = t0 - t3;
    const t11 = t1 + t2;
    const t12 = t1 - t2;

    data[r] = t10 + t11;
    data[r + 4] = t10 - t11;
    const z1 = (t12 + t13) * 0.707106781;
    data[r + 2] = t13 + z1;
    data[r + 6] = t13 - z1;

    const t10b = t4 + t5;
    const t11b = t5 + t6;
    const t12b = t6 + t7;
    const z5 = (t10b - t12b) * 0.382683433;
    const z2 = 0.5411961 * t10b + z5;
    const z4 = 1.306562965 * t12b + z5;
    const z3 = t11b * 0.707106781;
    const z11 = t7 + z3;
    const z13 = t7 - z3;

    data[r + 5] = z13 + z2;
    data[r + 3] = z13 - z2;
    data[r + 1] = z11 + z4;
    data[r + 7] = z11 - z4;
  }

  // 列一维 DCT
  for (let c = 0; c < 8; c++) {
    const d0 = data[c]!;
    const d1 = data[c + 8]!;
    const d2 = data[c + 16]!;
    const d3 = data[c + 24]!;
    const d4 = data[c + 32]!;
    const d5 = data[c + 40]!;
    const d6 = data[c + 48]!;
    const d7 = data[c + 56]!;

    const t0 = d0 + d7;
    const t7 = d0 - d7;
    const t1 = d1 + d6;
    const t6 = d1 - d6;
    const t2 = d2 + d5;
    const t5 = d2 - d5;
    const t3 = d3 + d4;
    const t4 = d3 - d4;

    const t10 = t0 + t3;
    const t13 = t0 - t3;
    const t11 = t1 + t2;
    const t12 = t1 - t2;

    data[c] = t10 + t11;
    data[c + 32] = t10 - t11;
    const z1 = (t12 + t13) * 0.707106781;
    data[c + 16] = t13 + z1;
    data[c + 48] = t13 - z1;

    const t10b = t4 + t5;
    const t11b = t5 + t6;
    const t12b = t6 + t7;
    const z5 = (t10b - t12b) * 0.382683433;
    const z2 = 0.5411961 * t10b + z5;
    const z4 = 1.306562965 * t12b + z5;
    const z3 = t11b * 0.707106781;
    const z11 = t7 + z3;
    const z13 = t7 - z3;

    data[c + 40] = z13 + z2;
    data[c + 24] = z13 - z2;
    data[c + 8] = z11 + z4;
    data[c + 56] = z11 - z4;
  }

  for (let i = 0; i < 64; i++) {
    const raw = data[i]! * fdtbl[i]!;
    outDu[ZIGZAG[i]!] = raw > 0 ? Math.floor(raw + 0.5) : Math.ceil(raw - 0.5);
  }
}

/** 把 RGBA 像素直接编码为标准 JFIF Baseline JPEG（4:2:0，纯内存，不碰 Canvas 或临时文件） */
export function encodeRgbaToJpeg(rgba: Uint8ClampedArray, width: number, height: number, quality = 80): Uint8Array {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    throw new Error('无效的 RGBA 图像尺寸或缓冲');
  }

  let cap = Math.max(4096, (width * height) >> 2);
  let buf = new Uint8Array(cap);
  let pos = 0;

  const ensure = (extra: number) => {
    if (pos + extra <= cap) return;
    while (cap < pos + extra) cap <<= 1;
    const next = new Uint8Array(cap);
    next.set(buf.subarray(0, pos));
    buf = next;
  };
  const writeByte = (b: number) => {
    if (pos >= cap) ensure(1);
    buf[pos++] = b & 0xff;
  };
  const writeWord = (w: number) => {
    ensure(2);
    buf[pos++] = (w >> 8) & 0xff;
    buf[pos++] = w & 0xff;
  };
  const writeBytes = (arr: readonly number[] | Uint8Array) => {
    ensure(arr.length);
    for (let i = 0; i < arr.length; i++) buf[pos++] = arr[i]! & 0xff;
  };

  let byteNew = 0;
  let bytePos = 7;
  const writeBits = (code: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      if ((code >> i) & 1) byteNew |= 1 << bytePos;
      bytePos -= 1;
      if (bytePos < 0) {
        if (byteNew === 0xff) {
          ensure(2);
          buf[pos++] = 0xff;
          buf[pos++] = 0x00;
        } else {
          writeByte(byteNew);
        }
        bytePos = 7;
        byteNew = 0;
      }
    }
  };

  const { yQt, uvQt, fdtblY, fdtblUV } = buildQuantTables(quality);

  // SOI
  writeWord(0xffd8);
  // APP0 (JFIF 1.1)
  writeWord(0xffe0);
  writeWord(16);
  writeBytes([0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  // DQT (Y=0, UV=1)
  writeWord(0xffdb);
  writeWord(132);
  writeByte(0);
  writeBytes(yQt);
  writeByte(1);
  writeBytes(uvQt);
  // SOF0 (Baseline DCT, 8-bit, 3 components, Y=2x2 4:2:0)
  writeWord(0xffc0);
  writeWord(17);
  writeByte(8);
  writeWord(height);
  writeWord(width);
  writeByte(3);
  writeBytes([1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  // DHT (4 tables)
  const writeDht = (info: number, bits: readonly number[], vals: readonly number[]) => {
    writeWord(0xffc4);
    writeWord(2 + 1 + 16 + vals.length);
    writeByte(info);
    writeBytes(bits);
    writeBytes(vals);
  };
  writeDht(0x00, STD_DC_Y_BITS, STD_DC_Y_VALS);
  writeDht(0x10, STD_AC_Y_BITS, STD_AC_Y_VALS);
  writeDht(0x01, STD_DC_UV_BITS, STD_DC_UV_VALS);
  writeDht(0x11, STD_AC_UV_BITS, STD_AC_UV_VALS);
  // SOS
  writeWord(0xffda);
  writeWord(12);
  writeByte(3);
  writeBytes([1, 0x00, 2, 0x11, 3, 0x11, 0x00, 0x3f, 0x00]);

  const block = new Float32Array(64);
  const du = new Int32Array(64);
  const cbBlock = new Float32Array(64);
  const crBlock = new Float32Array(64);

  const encodeBlock = (src: Float32Array, fdtbl: Float32Array, dcPrev: number, hDc: HuffmanTable, hAc: HuffmanTable): number => {
    fdctQuant(src, fdtbl, du);
    const dc = du[0]!;
    const diff = dc - dcPrev;
    if (diff === 0) {
      writeBits(hDc.codes[0]!, hDc.lens[0]!);
    } else {
      const abs = diff < 0 ? -diff : diff;
      const sz = bitSize(abs);
      writeBits(hDc.codes[sz]!, hDc.lens[sz]!);
      writeBits(diff < 0 ? (1 << sz) - 1 + diff : diff, sz);
    }

    let end0 = 63;
    while (end0 > 0 && du[end0] === 0) end0 -= 1;
    if (end0 === 0) {
      writeBits(hAc.codes[0]!, hAc.lens[0]!);
      return dc;
    }

    let i = 1;
    while (i <= end0) {
      let zeros = 0;
      while (du[i] === 0 && i <= end0) {
        zeros += 1;
        i += 1;
      }
      while (zeros >= 16) {
        writeBits(hAc.codes[0xf0]!, hAc.lens[0xf0]!);
        zeros -= 16;
      }
      const val = du[i]!;
      const abs = val < 0 ? -val : val;
      const sz = bitSize(abs);
      const sym = (zeros << 4) | sz;
      writeBits(hAc.codes[sym]!, hAc.lens[sym]!);
      writeBits(val < 0 ? (1 << sz) - 1 + val : val, sz);
      i += 1;
    }
    if (end0 < 63) writeBits(hAc.codes[0]!, hAc.lens[0]!);
    return dc;
  };

  let dcY = 0;
  let dcCb = 0;
  let dcCr = 0;
  const maxX = width - 1;
  const maxY = height - 1;

  for (let my = 0; my < height; my += 16) {
    for (let mx = 0; mx < width; mx += 16) {
      // 4 个 8×8 亮度块（左上、右上、左下、右下）
      for (let by = 0; by < 2; by++) {
        for (let bx = 0; bx < 2; bx++) {
          const ox = mx + bx * 8;
          const oy = my + by * 8;
          let idx = 0;
          for (let y = 0; y < 8; y++) {
            const py = oy + y <= maxY ? oy + y : maxY;
            const rowOff = py * width;
            for (let x = 0; x < 8; x++) {
              const px = ox + x <= maxX ? ox + x : maxX;
              const p = (rowOff + px) << 2;
              const r = rgba[p]!;
              const g = rgba[p + 1]!;
              const b = rgba[p + 2]!;
              block[idx++] = ((RGB_Y_R[r]! + RGB_Y_G[g]! + RGB_Y_B[b]!) >> 16) - 128;
            }
          }
          dcY = encodeBlock(block, fdtblY, dcY, HUFF_Y_DC, HUFF_Y_AC);
        }
      }

      // 1 个 8×8 Cb 块 + 1 个 8×8 Cr 块（2×2 区域均值下采样）
      let cIdx = 0;
      for (let cy = 0; cy < 8; cy++) {
        const y0 = my + cy * 2 <= maxY ? my + cy * 2 : maxY;
        const y1 = my + cy * 2 + 1 <= maxY ? my + cy * 2 + 1 : maxY;
        const r0 = y0 * width;
        const r1 = y1 * width;
        for (let cx = 0; cx < 8; cx++) {
          const x0 = mx + cx * 2 <= maxX ? mx + cx * 2 : maxX;
          const x1 = mx + cx * 2 + 1 <= maxX ? mx + cx * 2 + 1 : maxX;
          const p00 = (r0 + x0) << 2;
          const p01 = (r0 + x1) << 2;
          const p10 = (r1 + x0) << 2;
          const p11 = (r1 + x1) << 2;
          const r = (rgba[p00]! + rgba[p01]! + rgba[p10]! + rgba[p11]! + 2) >> 2;
          const g = (rgba[p00 + 1]! + rgba[p01 + 1]! + rgba[p10 + 1]! + rgba[p11 + 1]! + 2) >> 2;
          const b = (rgba[p00 + 2]! + rgba[p01 + 2]! + rgba[p10 + 2]! + rgba[p11 + 2]! + 2) >> 2;
          cbBlock[cIdx] = (RGB_CB_R[r]! + RGB_CB_G[g]! + RGB_CB_B[b]!) >> 16;
          crBlock[cIdx] = (RGB_CR_R[r]! + RGB_CR_G[g]! + RGB_CR_B[b]!) >> 16;
          cIdx += 1;
        }
      }
      dcCb = encodeBlock(cbBlock, fdtblUV, dcCb, HUFF_UV_DC, HUFF_UV_AC);
      dcCr = encodeBlock(crBlock, fdtblUV, dcCr, HUFF_UV_DC, HUFF_UV_AC);
    }
  }

  // 补齐末尾剩余比特（按 JPEG 规范用 1 填充）
  if (bytePos < 7) writeBits((1 << (bytePos + 1)) - 1, bytePos + 1);
  // EOI
  writeWord(0xffd9);
  return buf.subarray(0, pos);
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** 把二进制字节转为 Base64（优先用微信原生 wx.arrayBufferToBase64，测试或不支持环境走纯 JS 兜底） */
export function uint8ToBase64(bytes: Uint8Array): string {
  try {
    const anyWx = typeof wx !== 'undefined' ? (wx as unknown as { arrayBufferToBase64?: (ab: ArrayBuffer) => string }) : null;
    if (anyWx && typeof anyWx.arrayBufferToBase64 === 'function') {
      const ab =
        bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
          ? (bytes.buffer as ArrayBuffer)
          : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      return anyWx.arrayBufferToBase64(ab);
    }
  } catch {
    // 兜底走纯 JS
  }
  const out: string[] = [];
  const len = bytes.length;
  let i = 0;
  for (; i + 2 < len; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out.push(B64_CHARS[(n >> 18) & 63]! + B64_CHARS[(n >> 12) & 63]! + B64_CHARS[(n >> 6) & 63]! + B64_CHARS[n & 63]!);
  }
  if (i < len) {
    const a = bytes[i]!;
    const b = i + 1 < len ? bytes[i + 1]! : 0;
    const n = (a << 16) | (b << 8);
    out.push(B64_CHARS[(n >> 18) & 63]! + B64_CHARS[(n >> 12) & 63]! + (i + 1 < len ? B64_CHARS[(n >> 6) & 63]! : '=') + '=');
  }
  return out.join('');
}
