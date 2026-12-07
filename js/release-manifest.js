// P7-01 machine-readable release truth & compatibility manifest.

export const RELEASE_CACHE_VERSION = 'berrystudio-v135';

export function buildReleaseManifest({ generatedAt = new Date().toISOString() } = {}) {
  return JSON.parse(JSON.stringify({
    schema: 'berrystudio.release-manifest.v1',
    generatedAt,
    cacheVersion: RELEASE_CACHE_VERSION,
    reviewedProgramFamilies: [
      'woven-a-line-skirt',
      'woven-basic-bodice',
      'woven-basic-dress',
      'woven-basic-trousers',
      'woven-basic-shirt',
      'woven-modest-abaya',
    ],
    programCapabilities: [
      'defineVariable',
      'placePoint',
      'lineBetween',
      'promotePiece',
      'setPieceRole',
      'setPieceConstruction',
      'addDart',
      'addCurve',
    ],
    mannequinCatalog: {
      totalCount: 44,
      categories: ['women', 'men', 'girls', 'boys'],
      sizeRange: 'XXS-6XL',
    },
    clothLab: {
      qualityTiers: ['default', 'high'],
      fitMaps: ['none', 'strain', 'pressure', 'xray'],
      poses: ['standing', 'apose', 'tpose', 'contrapposto', 'editorial', 'showcase', 'arms_up', 'seated', 'walk', 'catwalk'],
      interliningSupported: true,
    },
    exports: {
      svg: 'verified-1to1',
      pdf: 'verified-calibration-square-and-a4-letter-a0',
      dxf: 'verified-aama-scale-and-reimport',
      hpgl: 'verified-plotter-scale',
      obj: 'verified-3d-mesh',
      techPack: 'verified-4-angle-and-graded-spec',
      usdz: 'implemented-physical-ios-quicklook-skipped-by-owner',
    },
    aiAdapters: {
      textAndVisionProviders: 9,
      bundledOnnxModel: 'models/berrystudio_photo2pattern_v1.onnx',
      offlinePhotoDigitizer: true,
    },
  }));
}
