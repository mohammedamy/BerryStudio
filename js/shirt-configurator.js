import { createWovenBasicShirtProgram } from './pattern-program.js';

export const WOVEN_BASIC_SHIRT_CONFIG_VERSION = 1;
export const WOVEN_BASIC_SHIRT_OPTIONS = Object.freeze({
  silhouette: Object.freeze(['classic']),
  length: Object.freeze(['short', 'regular', 'long']),
  sleeve: Object.freeze(['short', 'long']),
  collar: Object.freeze(['classic-two-piece']),
  closure: Object.freeze(['button-front']),
  fabric: Object.freeze(['woven']),
  seamAllowanceCm: Object.freeze([1.5]),
});

const fail = (code) => { throw new Error(code); };
const has = (key, value) => WOVEN_BASIC_SHIRT_OPTIONS[key].includes(value);
const text = (value) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 80;
const copy = (value) => JSON.parse(JSON.stringify(value));

export function createWovenBasicShirtConfiguration(input = {}) {
  const result = {
    version: 1,
    family: 'woven-basic-shirt',
    silhouette: input.silhouette ?? 'classic',
    length: input.length ?? 'regular',
    sleeve: input.sleeve ?? 'long',
    collar: input.collar ?? 'classic-two-piece',
    closure: input.closure ?? 'button-front',
    fabric: input.fabric ?? 'woven',
    seamAllowanceCm: input.seamAllowanceCm ?? 1.5,
    measurementProfileId: input.measurementProfileId ?? null,
  };
  validateWovenBasicShirtConfiguration(result);
  return Object.freeze(result);
}

export function validateWovenBasicShirtConfiguration(config) {
  const keys = [
    'version',
    'family',
    'silhouette',
    'length',
    'sleeve',
    'collar',
    'closure',
    'fabric',
    'seamAllowanceCm',
    'measurementProfileId',
  ];
  if (
    !config
    || typeof config !== 'object'
    || Array.isArray(config)
    || Object.keys(config).some((key) => !keys.includes(key))
    || config.version !== WOVEN_BASIC_SHIRT_CONFIG_VERSION
    || config.family !== 'woven-basic-shirt'
  ) fail('shirtConfigurationInvalid');
  for (const key of ['silhouette', 'length', 'sleeve', 'collar', 'closure', 'fabric', 'seamAllowanceCm']) {
    if (!has(key, config[key])) fail('shirtConfigurationInvalid');
  }
  if (config.measurementProfileId !== null && !text(config.measurementProfileId)) fail('shirtConfigurationInvalid');
  return true;
}

export function configurationToWovenBasicShirtProgram(config) {
  validateWovenBasicShirtConfiguration(config);
  return createWovenBasicShirtProgram(config.length, config.sleeve);
}

export function summarizeWovenBasicShirtConfiguration(config, language = 'en') {
  validateWovenBasicShirtConfiguration(config);
  const lenEn = { short: 'short', regular: 'regular', long: 'long' }[config.length];
  const lenAr = { short: 'قصير', regular: 'متوسط', long: 'طويل' }[config.length];
  const slvEn = config.sleeve === 'short' ? 'short sleeves' : 'long sleeves';
  const slvAr = config.sleeve === 'short' ? 'أكمام قصيرة' : 'أكمام طويلة';
  return language === 'ar'
    ? `قميص منسوج كلاسيكي، ${lenAr}، ${slvAr}، ياقة من قطعتين مع قاعدة، سماحية ${config.seamAllowanceCm} سم`
    : `${lenEn} classic woven shirt, ${slvEn}, two-piece collar with stand, ${config.seamAllowanceCm} cm seam allowance`;
}

export function diffWovenBasicShirtConfiguration(before, after) {
  validateWovenBasicShirtConfiguration(before);
  validateWovenBasicShirtConfiguration(after);
  return ['silhouette', 'length', 'sleeve', 'collar', 'closure', 'fabric', 'seamAllowanceCm']
    .filter((field) => before[field] !== after[field])
    .map((field) => ({ field, before: before[field], after: after[field] }));
}

export function serializeWovenBasicShirtConfiguration(config) {
  validateWovenBasicShirtConfiguration(config);
  return copy(config);
}
