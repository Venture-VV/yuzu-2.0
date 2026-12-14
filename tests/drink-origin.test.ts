import { expect, it } from 'vitest';
import { defaultDrinkOrigin } from '../src/client/features/print-design/drinkOrigin';

it('从内网或其他管理入口打开，饮品扫码页仍按所属实例选用公网域名', () => {
  for (const origin of ['http://192.168.1.20:8890', 'https://admin.example']) {
    expect(defaultDrinkOrigin('demo', origin)).toBe('https://demo.yuzusystem.xyz');
    expect(defaultDrinkOrigin('prod', origin)).toBe('https://sys.yuzusystem.xyz');
  }
});

it('其他实例只沿用自己的 HTTPS 地址，不把内网 HTTP 地址印到杯贴上', () => {
  expect(defaultDrinkOrigin('shadow', 'https://shadow.example')).toBe('https://shadow.example');
  expect(defaultDrinkOrigin('test', 'http://127.0.0.1:8890')).toBe('');
});
