/**
 * Mirror-Fold 2.0 (3D Parchment Tear + Parallax Interior Mirrored World)
 * & Shadow World 2.0 (View-Dependent Lenticular Parallel Manifold)
 * & Interactive Etched Brass Optical Portal Lens GLSL Library.
 *
 * Pure procedural + zero-extra-sampler (0 new `uniform sampler2D`) ES module
 * designed to be interpolated into `surface.js` after `uAlbedoMap` / `uNormalMap`
 * and `GLSL_TEMPORAL_FIELD_LIB`.
 */

export const SHADOW_MIRROR_PALETTE = Object.freeze({
  parchmentBronze: [0.25, 0.16, 0.095],
  coffeeStainOchre: [0.18, 0.070, 0.044],
  obsidianRidge: [0.022, 0.026, 0.042],
  abyssalIndigoSea: [0.014, 0.036, 0.094],
  abyssalCrimsonCurrent: [0.19, 0.030, 0.038],
  tearCharredEdge: [0.070, 0.032, 0.016],
  tearCrimsonBevel: [0.24, 0.032, 0.028],
  tearKintsugiGold: [1.0, 0.80, 0.34],
  shadowSliceAIndigo: [0.18, 0.36, 0.60],
  shadowSliceBLava: [0.96, 0.42, 0.10],
  shadowSliceCBrass: [0.88, 0.70, 0.32],
  shadowSliceDAbyss: [0.20, 0.50, 0.64],
  brassBezelBase: [0.76, 0.56, 0.24],
  brassBezelHighlight: [1.0, 0.90, 0.60],
});

export const GLSL_SHADOW_MIRROR_LIB = /* glsl */ `
// ============================================================================
// Mirror-Fold 2.0 Parallax Interior Mirror & Shadow World 2.0 Lenticular Manifold
// Zero extra texture samplers; 100% zero-cost pass-through when W==0 & inactive.
// ============================================================================

const float SM_PI = 3.14159265359;
const float SM_TWO_PI = 6.28318530718;

struct SmLensMetrics {
  float mask;        // 1 inside aperture, 0 outside (anti-aliased)
  float outerRing;   // Primary beveled brass outer bezel
  float innerRing;   // Secondary fine inner calibration ring
  float tickMark;    // Etched astrolabe graduation ticks between rings
  float bezelGroove; // Dark recessed metallic groove framing the brass rings
  float refractHalo; // Curved glass dispersion halo near inner rim
  float dropShadow;  // Subtle shadow cast onto surface just outside bezel
  float azimuth;     // Angle around lens center in radians
  float normDist;    // ang / lensRad
  vec3  lensDir;     // Magnified spherical direction inside convex optical lens
};

SmLensMetrics smComputeLensMetrics(vec3 sphereDir, float lensStr) {
  SmLensMetrics m;
  m.mask = 0.0;
  m.outerRing = 0.0;
  m.innerRing = 0.0;
  m.tickMark = 0.0;
  m.bezelGroove = 0.0;
  m.refractHalo = 0.0;
  m.dropShadow = 0.0;
  m.azimuth = 0.0;
  m.normDist = 2.0;
  m.lensDir = sphereDir;

  if (lensStr <= 0.0005) {
    return m;
  }

  float rawLen = length(uAugurLens.xyz);
  if (rawLen <= 1e-5) {
    return m;
  }
  vec3 lensCenter = uAugurLens.xyz / rawLen;
  float lensRad = max(0.045, uAugurLens.w);

  float cosAng = clamp(dot(sphereDir, lensCenter), -1.0, 1.0);
  float ang = acos(cosAng);
  float aa = max(0.0014, fwidth(ang) * 1.15);
  m.normDist = ang / lensRad;

  vec3 refAxis = abs(lensCenter.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 lTan = normalize(cross(refAxis, lensCenter));
  vec3 lBitan = cross(lensCenter, lTan);
  vec3 offsetDir = sphereDir - lensCenter * cosAng;
  m.azimuth = atan(dot(offsetDir, lBitan), dot(offsetDir, lTan));

  m.mask = (1.0 - smoothstep(lensRad - aa * 1.3, lensRad + aa * 0.5, ang)) * lensStr;

  // Convex glass subtle barrel magnification inside the lens aperture
  if (m.mask > 0.001) {
    float rNorm = clamp(m.normDist, 0.0, 1.0);
    float magPull = 0.09 * (1.0 - rNorm * rNorm);
    m.lensDir = normalize(mix(sphereDir, lensCenter, magPull * m.mask));
  }

  float ringDist = abs(ang - lensRad);
  float innerRad = lensRad * 0.918;
  float innerDist = abs(ang - innerRad);
  m.outerRing = (1.0 - smoothstep(0.0009, 0.0030 + aa, ringDist)) * lensStr;
  m.innerRing = (1.0 - smoothstep(0.0004, 0.0014 + aa, innerDist)) * lensStr;

  float grooveOuter = (1.0 - smoothstep(0.0006, 0.0019 + aa, abs(ang - (lensRad + 0.0035)))) * 0.88;
  float grooveInner = (1.0 - smoothstep(0.0006, 0.0018 + aa, abs(ang - (lensRad - 0.0035)))) * 0.74;
  m.bezelGroove = max(grooveOuter, grooveInner) * lensStr;

  float betweenRings = smoothstep(innerRad - aa, innerRad + aa * 1.1, ang)
                     * (1.0 - smoothstep(lensRad - aa * 1.1, lensRad + aa, ang));
  float cardinalTick = smoothstep(0.986, 0.9985, cos(m.azimuth * 4.0));
  float majorTick = smoothstep(0.974, 0.997, cos(m.azimuth * 12.0)) * 0.85;
  float minorTick = smoothstep(0.984, 0.9985, cos(m.azimuth * 48.0)) * 0.44;
  m.tickMark = max(cardinalTick, max(majorTick, minorTick)) * betweenRings * lensStr;

  float innerEdge = abs(ang - lensRad * 0.958);
  m.refractHalo = exp(-pow(innerEdge / max(lensRad * 0.058, 0.010), 2.0)) * lensStr;

  float outsideBand = smoothstep(lensRad + 0.002, lensRad + 0.005 + aa, ang)
                    * (1.0 - smoothstep(lensRad + 0.006, lensRad + 0.022 + aa * 1.8, ang));
  m.dropShadow = outsideBand * lensStr;

  return m;
}

vec2 smLonLatToEqUV(float lonRad, float latRad) {
  return vec2(
    fract(lonRad / SM_TWO_PI + 0.5),
    clamp(latRad / SM_PI + 0.5, 0.001, 0.999)
  );
}

// ============================================================================
// 1. Mirror-Fold 2.0: Organic Coffee-Stain Capillary & 3D Parchment Tear Field
// ============================================================================
float smSampleCoffeeStainPotential(vec3 sphereDir, float oceanMask, float elevNorm) {
  float seedAngle = uShadowParams.x * 0.45 + 1.08;
  vec3 foldOrigin = normalize(vec3(cos(seedAngle) * 0.84, 0.48, sin(seedAngle) * 0.84));
  float macroSweep = dot(sphereDir, foldOrigin) * 0.5 + 0.5;

  vec4 fbmA = psFbm3DGrad(sphereDir * 2.15 + vec3(1.73, -2.41, 0.89));
  vec3 warp = vec3(
    fbmA.x - 0.5,
    psNoise3D(sphereDir * 2.8 + vec3(5.1, 1.8, -3.4)) - 0.5,
    psNoise3D(sphereDir * 2.8 + vec3(-2.7, 4.6, 2.2)) - 0.5
  );
  float mesoLobe = psFbm3DGrad(sphereDir * 5.6 + warp * 1.85).x;
  float fiberBleed = psNoise3D(sphereDir * 22.0 + warp * 2.2);

  float coastCapillary = clamp(oceanMask * (1.0 - oceanMask) * 4.0, 0.0, 1.0);
  float valleyCapillary = (1.0 - smoothstep(0.10, 0.55, elevNorm)) * (1.0 - oceanMask);
  float capillaryBias = coastCapillary * 0.075 + valleyCapillary * 0.045;

  float raw = macroSweep * 0.46 + fbmA.x * 0.32 + mesoLobe * 0.16 + fiberBleed * 0.06 - capillaryBias;
  return clamp(raw, 0.0, 1.0);
}

// ============================================================================
// 2. Mirror-Fold 2.0: Parallax Interior Mirrored World (Zero Extra Samplers)
// ============================================================================
vec3 smEvalParallaxMirrorWorld(
  vec3 sphereDir,
  vec3 sunDir,
  vec3 viewDir,
  vec3 uAxis,
  vec3 vAxis,
  float interiorDepth,
  vec4 fbmMeso
) {
  float lon = atan(sphereDir.x, sphereDir.z);
  float lat = asin(clamp(sphereDir.y, -1.0, 1.0));
  float anchorLon = uTemporalAnchor.w;

  float lonMirror = 2.0 * anchorLon - lon;

  float ndvSafe = max(abs(dot(viewDir, sphereDir)), 0.28);
  vec2 viewTan = clamp(vec2(dot(viewDir, uAxis), dot(viewDir, vAxis)) / ndvSafe, vec2(-2.2), vec2(2.2));

  float lonParallax = lonMirror + viewTan.x * interiorDepth;
  float latParallax = lat - viewTan.y * interiorDepth * 0.78;
  vec2 uvMirror = smLonLatToEqUV(lonParallax, latParallax);

  vec3 mAlb = vec3(0.24, 0.18, 0.14);
  if (uHasAlbedoMap > 0.5) {
    mAlb = texture2D(uAlbedoMap, uvMirror).rgb;
  } else {
    float pN = psFbm3DGrad(vec3(-sphereDir.x, sphereDir.y, sphereDir.z) * 4.5).x;
    mAlb = mix(vec3(0.06, 0.12, 0.26), vec3(0.26, 0.30, 0.18), smoothstep(0.45, 0.55, pN));
  }

  vec3 mNrmTS = vec3(0.0, 0.0, 1.0);
  if (uHasNormalMap > 0.5) {
    mNrmTS = texture2D(uNormalMap, uvMirror).xyz * 2.0 - 1.0;
    mNrmTS.x = -mNrmTS.x;
  }

  vec3 mPos = vec3(-sphereDir.x, sphereDir.y, sphereDir.z);
  vec4 microGrad = psFbm3DGrad(mPos * 18.0 + vec3(2.1, -1.4, 3.3));
  vec4 fineGrain = psNoise3DGrad(mPos * 52.0 + vec3(-5.2, 3.7, 1.9));
  float ridgeMicro = psRidgedFbm3D(mPos * 14.0 + vec3(-3.2, 2.4, 1.7));
  vec3 mTanGrad = (microGrad.yzw * 0.72 + fineGrain.yzw * 0.28);
  mTanGrad -= sphereDir * dot(mTanGrad, sphereDir);
  vec3 N_mirror = normalize(sphereDir + uAxis * (mNrmTS.x * 2.65) + vAxis * (mNrmTS.y * 2.65) - mTanGrad * 0.32);

  // Physical multi-cue ocean classifier (zero extra samplers: reuses uRoughnessMap + uBiomeMaskMap + uNormalMap + uAlbedoMap)
  float mLuma = dot(mAlb, vec3(0.2126, 0.7152, 0.0722));
  float mRough = (uHasRoughnessMap > 0.5) ? texture2D(uRoughnessMap, uvMirror).r : 0.72;
  float mFlat = 1.0 - smoothstep(0.055, 0.19, length(mNrmTS.xy));
  float roughSea = (uHasRoughnessMap > 0.5) ? (1.0 - smoothstep(0.26, 0.52, mRough)) * (0.50 + 0.50 * mFlat) : 0.0;
  float biomeSea = 0.0;
  if (uHasBiomeMaskMap > 0.5) {
    vec4 mBio = texture2D(uBiomeMaskMap, uvMirror);
    float bioSum = mBio.r + mBio.g + mBio.b + mBio.a;
    biomeSea = (1.0 - smoothstep(0.03, 0.14, bioSum)) * mFlat;
  }
  float blueExcess = mAlb.b - max(mAlb.r, mAlb.g) * 0.96;
  float blueSea = smoothstep(0.010, 0.070, blueExcess) * (1.0 - smoothstep(0.34, 0.58, mLuma)) * mFlat;
  float rawSea = clamp(max(roughSea, max(biomeSea, blueSea)), 0.0, 1.0);
  float mSeaMask = smoothstep(0.30, 0.56, rawSea);
  float coastGrad = clamp(length(vec2(dFdx(mSeaMask), dFdy(mSeaMask))) * 4.5, 0.0, 1.0);
  float mCoastBand = clamp(pow(mSeaMask * (1.0 - mSeaMask) * 4.0, 3.5) * max(coastGrad, 0.35), 0.0, 1.0);

  // --- Mirrored Continent: Antique Dark Bronze + Coffee-Stain Drying Rings + Obsidian Spines ---
  float reliefHeight = clamp(mLuma * 1.20 + ridgeMicro * 0.45, 0.0, 1.0);
  float nrmSlope = clamp(length(mNrmTS.xy) * 1.45 + (1.0 - dot(N_mirror, sphereDir)) * 1.65, 0.0, 1.0);

  float stainField = psFbm3DGrad(mPos * 5.8 + vec3(4.2, -1.9, 2.7)).x;
  float ringPhase = abs(fract(stainField * 3.2) - 0.5);
  float coffeeRing = (1.0 - smoothstep(0.02, 0.14, ringPhase)) * (1.0 - nrmSlope * 0.65);

  vec3 stainValleys = vec3(0.058, 0.030, 0.032);
  vec3 antiqueBronze = vec3(0.175, 0.112, 0.064);
  vec3 parchmentHighlight = vec3(0.235, 0.148, 0.078);
  vec3 oxidizedBasalt = vec3(0.048, 0.042, 0.058);
  vec3 obsidianCrest = vec3(0.016, 0.022, 0.044);
  vec3 coffeeRingCol = vec3(0.130, 0.038, 0.028);

  // Convert flat polar/high-albedo expanses into rich oxidized basalt & dark antique bronze (zero pale cream patches)
  float flatHighland = smoothstep(0.48, 0.86, reliefHeight) * (1.0 - smoothstep(0.05, 0.22, nrmSlope));
  vec3 landAlbedo = mix(stainValleys, antiqueBronze, smoothstep(0.16, 0.56, reliefHeight));
  landAlbedo = mix(landAlbedo, parchmentHighlight, smoothstep(0.56, 0.88, reliefHeight) * (0.30 + 0.70 * stainField));
  landAlbedo = mix(landAlbedo, oxidizedBasalt, flatHighland * (0.45 + 0.40 * ridgeMicro));
  landAlbedo = mix(landAlbedo, coffeeRingCol, coffeeRing * 0.58);
  landAlbedo = mix(landAlbedo, obsidianCrest, smoothstep(0.16, 0.54, nrmSlope) * 0.78);
  landAlbedo *= (0.80 + 0.36 * fineGrain.x);

  float sunNdotL = dot(N_mirror, sunDir);
  float keyDiff = max(sunNdotL, 0.0);
  float wrapDiff = clamp((sunNdotL + 0.20) / 1.20, 0.0, 1.0);
  vec3 abyssFillDir = normalize(-sunDir * 0.65 + vec3(0.0, 0.58, 0.48));
  float fillDiff = max(dot(N_mirror, abyssFillDir), 0.0);

  vec3 landLit = landAlbedo * (
    vec3(1.18, 0.80, 0.44) * (keyDiff * 1.18 + wrapDiff * 0.18)
    + vec3(0.07, 0.15, 0.34) * (0.24 + 0.48 * fillDiff)
  );

  vec3 H_sun = normalize(sunDir + viewDir);
  float landSpec = pow(max(dot(N_mirror, H_sun), 0.0), 38.0) * (0.28 + 0.72 * nrmSlope);
  landLit += mix(vec3(0.34, 0.48, 0.72), vec3(0.94, 0.60, 0.24), smoothstep(0.25, 0.75, ridgeMicro)) * landSpec * 0.46;

  float ndvMir = clamp(abs(dot(N_mirror, viewDir)), 0.0, 1.0);
  float landRim = pow(1.0 - ndvMir, 2.8) * (0.30 + 0.70 * nrmSlope);
  landLit += vec3(0.84, 0.46, 0.16) * landRim * 0.44;

  // --- Mirrored Ocean: Deep Luminous Abyssal Indigo + Oxblood Undercurrent Filaments ---
  float tFlow = -uTime * 0.05;
  float seaRibbon = psRidgedFbm3D(mPos * 10.5 + vec3(tFlow, -tFlow * 0.6, 1.8));
  vec4 swellG = psNoise3DGrad(mPos * 34.0 + vec3(tFlow * 2.0, 0.0, -tFlow * 1.4));
  vec3 gTan = swellG.yzw - sphereDir * dot(swellG.yzw, sphereDir);
  vec3 N_sea = normalize(sphereDir - gTan * 0.072);

  vec3 deepIndigo = vec3(0.016, 0.056, 0.188);
  vec3 midIndigo = vec3(0.038, 0.120, 0.298);
  vec3 oxbloodVein = vec3(0.28, 0.044, 0.072);

  vec3 seaCol = mix(deepIndigo, midIndigo, smoothstep(0.05, 0.34, mLuma) * 0.48 + 0.52 * swellG.x);
  seaCol = mix(seaCol, oxbloodVein, smoothstep(0.60, 0.90, seaRibbon) * 0.38);

  float seaDiff = clamp(dot(N_sea, sunDir) * 0.5 + 0.5, 0.0, 1.0);
  float seaFres = pow(1.0 - clamp(abs(dot(N_sea, viewDir)), 0.0, 1.0), 2.6);
  seaCol *= (0.72 + 0.62 * seaDiff);
  seaCol += mix(vec3(0.08, 0.24, 0.54), vec3(0.32, 0.16, 0.14), seaDiff * 0.45) * seaFres * 0.54;

  float seaSpec = pow(max(dot(N_sea, H_sun), 0.0), 56.0);
  seaCol += vec3(0.62, 0.78, 0.96) * seaSpec * 0.36;

  vec3 mirrorCol = mix(landLit, seaCol, mSeaMask);

  // Razor-sharp charred parchment rim + antique-gold fault hairline strictly along mirrored coastline
  if (mCoastBand > 0.01) {
    mirrorCol = mix(mirrorCol, vec3(0.08, 0.032, 0.022), mCoastBand * 0.62);
    mirrorCol += vec3(0.96, 0.66, 0.24) * pow(mCoastBand, 1.6) * (0.45 + 0.55 * fbmMeso.x) * 0.52;
  }

  return mirrorCol;
}

// ============================================================================
// 3. Shadow World 3.0: Primary World X_0 + Candidate Branch Conflict Residual C(x)
//    & Single Dominant Branch Dual Projection Delta S = S_2 - S_1
//    (100% clean where no conflict; restrained 3-layer expression)
// ============================================================================
float smCityGridMask(vec3 sphereDir, float elevNorm, float slope, float oceanMask) {
  float habitable = (1.0 - oceanMask)
                  * smoothstep(0.02, 0.10, elevNorm)
                  * (1.0 - smoothstep(0.36, 0.60, elevNorm))
                  * (1.0 - smoothstep(0.10, 0.30, slope));
  if (habitable <= 0.01) return 0.0;
  float district = psNoise3D(sphereDir * 11.0 + vec3(2.3, -1.7, 4.1));
  return habitable * smoothstep(0.64, 0.82, district);
}

float smCityGridSDF(vec3 sphereDir) {
  float lon = atan(sphereDir.x, sphereDir.z);
  float lat = asin(clamp(sphereDir.y, -1.0, 1.0));
  vec2 g = vec2(lon * 18.0, lat * 18.0);
  vec2 cell = abs(fract(g) - 0.5);
  float citadelBox = max(cell.x, cell.y) - 0.32;
  float wallNoise = psNoise3D(sphereDir * 24.0 + vec3(1.1, 3.4, -2.2));
  return citadelBox + (wallNoise - 0.5) * 0.035;
}

vec3 smEvalShadowConflictResidual(
  vec3 baseColor,
  vec3 sphereDir,
  vec3 sunDir,
  vec3 viewDir,
  vec3 uAxis,
  vec3 vAxis,
  float ndotv,
  float sunElev,
  float terrainSelfShadow,
  float cloudShadowFactor,
  float terminatorBand,
  float oceanMask,
  float elevNorm,
  float slope,
  vec4 fbmMeso,
  float effShadow,
  float lensMask
) {
  float nightUmbra = 1.0 - smoothstep(-0.14, 0.08, sunElev);
  float slopeShadow = smoothstep(0.36, 0.82, 1.0 - terrainSelfShadow) * (1.0 - smoothstep(0.16, 0.48, sunElev));
  float termFriction = terminatorBand * 0.72;

  float shadowWindow = clamp(max(nightUmbra, max(slopeShadow * 0.85, termFriction)), 0.0, 1.0);
  shadowWindow = max(shadowWindow, lensMask);

  if (shadowWindow <= 0.015) {
    return baseColor;
  }

  // Observation path optical phase: phi = oint_gamma A (driven by W, view azimuth, ndotv, sun seed)
  float viewAz = atan(dot(viewDir, uAxis), dot(viewDir, vAxis));
  float obsPhase = uTemporalPhaseW.x * SM_PI
                 + viewAz * 0.85
                 + ndotv * 0.75
                 + uShadowParams.x * 0.45
                 + uShadowParams.y * 0.10;

  // Select ONLY 1 dominant candidate branch at this viewpoint/phase (zero 4-map simultaneous smearing)
  float cyc = fract(obsPhase / SM_TWO_PI) * 4.0;
  int domBranch = int(floor(cyc));

  float lon = atan(sphereDir.x, sphereDir.z);
  float lat = asin(clamp(sphereDir.y, -1.0, 1.0));
  float primaryLand = 1.0 - oceanMask;

  // --- Evaluate localized candidate branch divergence signals ---
  // Branch 0: Shifted-Tectonics Coastline (+14 deg lon, +3.8 deg lat)
  vec2 uvShift0 = smLonLatToEqUV(lon + 0.244, clamp(lat + 0.066, -1.52, 1.52));
  float landShift0 = primaryLand;
  float elevShift0 = elevNorm;
  if (uHasAlbedoMap > 0.5) {
    vec3 alb0 = texture2D(uAlbedoMap, uvShift0).rgb;
    float lum0 = dot(alb0, vec3(0.299, 0.587, 0.114));
    float flat0 = 1.0;
    if (uHasNormalMap > 0.5) {
      vec3 n0 = texture2D(uNormalMap, uvShift0).xyz * 2.0 - 1.0;
      flat0 = 1.0 - smoothstep(0.03, 0.14, length(n0.xy));
    }
    float blue0 = smoothstep(0.010, 0.075, alb0.b - max(alb0.r, alb0.g) * 0.96) * (1.0 - smoothstep(0.30, 0.52, lum0)) * flat0;
    float roughSea0 = 0.0;
    if (uHasRoughnessMap > 0.5) {
      float r0 = texture2D(uRoughnessMap, uvShift0).r;
      roughSea0 = (1.0 - smoothstep(0.22, 0.44, r0)) * (0.45 + 0.55 * flat0);
    }
    landShift0 = 1.0 - clamp(max(roughSea0, blue0), 0.0, 1.0);
    elevShift0 = clamp(lum0 * 1.15, 0.0, 1.0);
  } else {
    float p0 = psFbm3DGrad((sphereDir + uAxis * 0.16 + vAxis * 0.06) * 4.5).x;
    landShift0 = smoothstep(0.45, 0.55, p0);
    elevShift0 = p0;
  }
  float coastBand0 = clamp(primaryLand * (1.0 - primaryLand) * 4.0, 0.0, 1.0);
  float coastBandShift = clamp(landShift0 * (1.0 - landShift0) * 4.0, 0.0, 1.0);
  float div0 = clamp(abs(landShift0 - primaryLand) * 0.72 + max(coastBand0, coastBandShift) * 0.55, 0.0, 1.0);

  // Branch 1: Ruined City-State Ghost Footprints (only in habitable coastal/basin pockets)
  float div1 = smCityGridMask(sphereDir, elevNorm, slope, oceanMask);

  // Branch 2: Displaced Mountain Ridge Spines (only on steep terrain / mountain belts)
  float mountainEnv = (1.0 - oceanMask) * smoothstep(0.14, 0.44, slope + elevNorm * 0.35);
  float ridgePrimary = psRidgedFbm3D(sphereDir * 10.5);
  float ridgeDisplaced = psRidgedFbm3D((sphereDir + uAxis * 0.042 - vAxis * 0.030) * 10.5);
  float div2 = mountainEnv * clamp(abs(ridgeDisplaced - ridgePrimary) * 2.2 + smoothstep(0.58, 0.88, max(ridgePrimary, ridgeDisplaced)) * 0.45, 0.0, 1.0);

  // Branch 3: Ancient Meridian / Tower Fault Arcs (sparse tectonic seams)
  vec3 ancDir = length(uTemporalAnchor.xyz) > 0.1 ? normalize(uTemporalAnchor.xyz) : normalize(vec3(-0.73, 0.20, 0.65));
  float ancAng = acos(clamp(dot(sphereDir, ancDir), -1.0, 1.0));
  float faultField = psRidgedFbm3D(sphereDir * 6.5 + vec3(0.8, -1.2, 2.1));
  float div3 = smoothstep(0.70, 0.92, faultField) * (0.45 + 0.55 * (1.0 - oceanMask));

  // Conflict Residual C(x) = sum_i w_i ||X_i - X_bar||^2
  float meanDiv = 0.25 * (div0 + div1 + div2 + div3);
  float d0 = div0 - meanDiv;
  float d1 = div1 - meanDiv;
  float d2 = div2 - meanDiv;
  float d3 = div3 - meanDiv;
  float conflictVar = 0.25 * (d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3);
  float peakDiv = max(max(div0, div1), max(div2, div3));
  float conflictC = clamp(sqrt(conflictVar) * 2.1 + peakDiv * 0.52, 0.0, 1.0);

  // Restraint Gate: 100% clean night hemisphere & flat ocean/terrain where conflict is low
  float conflictActive = smoothstep(0.22, 0.54, conflictC);
  if (conflictActive <= 0.002) {
    return baseColor;
  }

  // --- Single Dominant Branch Dual Projection Difference: Delta S = S_2 - S_1 ---
  float S1 = 0.0;
  float S2 = 0.0;
  float branchLocalMask = conflictActive;

  if (domBranch == 0) {
    // Coastline / elevation contour shift
    S1 = (primaryLand - 0.5) + (elevNorm - 0.35) * 0.35;
    S2 = (landShift0 - 0.5) + (elevShift0 - 0.35) * 0.35;
    branchLocalMask *= smoothstep(0.15, 0.55, div0);
  } else if (domBranch == 1) {
    // Ruined city-state masonry & citadel outline vs natural terrain contour
    S1 = (elevNorm - 0.28) * 1.4;
    S2 = smCityGridSDF(sphereDir + uAxis * (0.004 * cos(obsPhase)) + vAxis * (0.004 * sin(obsPhase)));
    branchLocalMask *= smoothstep(0.15, 0.50, div1);
  } else if (domBranch == 2) {
    // Displaced mountain ridge crest vs primary ridge crest
    S1 = ridgePrimary - 0.68;
    S2 = ridgeDisplaced - 0.68;
    branchLocalMask *= smoothstep(0.15, 0.50, div2);
  } else {
    // Meridian & Tower fault arc vs primary elevation contour
    S1 = (elevNorm - 0.34) * 1.3;
    S2 = abs(fract(ancAng * 4.5 + fbmMeso.x * 0.12) - 0.5) - 0.25;
    branchLocalMask *= smoothstep(0.18, 0.55, div3);
  }

  if (branchLocalMask <= 0.002) {
    return baseColor;
  }

  float deltaS = S2 - S1;

  // Layer 2: Ultra-thin dual contours strictly at high-C(x) divergence positions
  float fw1 = clamp(fwidth(S1), 0.0014, 0.009);
  float fw2 = clamp(fwidth(S2), 0.0014, 0.009);
  float contour1 = 1.0 - smoothstep(fw1 * 0.15, fw1 * 0.72, abs(S1));
  float contour2 = 1.0 - smoothstep(fw2 * 0.15, fw2 * 0.72, abs(S2));

  float activeWeight = branchLocalMask * shadowWindow * effShadow;
  float lensBoost = mix(1.0, 1.32, lensMask);

  vec3 colContour1 = vec3(0.18, 0.26, 0.42); // Restrained cool slate-indigo primary contour
  vec3 colContour2 = mix(vec3(0.54, 0.60, 0.70), vec3(0.74, 0.64, 0.46), terminatorBand * 0.65); // Restrained moonlit silver

  vec3 result = baseColor;
  // Subtle optical clarity lift inside the brass lens only
  if (lensMask > 0.01) {
    result = mix(result, result * 1.10 + vec3(0.006, 0.009, 0.015), lensMask * 0.45);
  }

  result = mix(result, colContour1, clamp(contour1 * activeWeight * 0.42 * lensBoost, 0.0, 0.58));
  result = mix(result, colContour2, clamp(contour2 * activeWeight * 0.34 * lensBoost, 0.0, 0.48));

  // Layer 3: Very faint dark-silver conflict interference caustics ONLY at conflict focal points
  float focalMask = smoothstep(0.42, 0.78, conflictC) * smoothstep(0.05, 0.28, abs(deltaS));
  if (focalMask > 0.005) {
    float causticTex = psRidgedFbm3D(sphereDir * 14.0 + vec3(obsPhase * 0.15, -0.7, 1.3));
    float causticWave = pow(max(0.0, sin(deltaS * 18.0 + obsPhase * 1.5 + causticTex * 3.8)), 5.0);
    vec3 darkSilver = vec3(0.44, 0.50, 0.60);
    result += darkSilver * causticWave * focalMask * activeWeight * mix(0.20, 0.38, lensMask);
  }

  return result;
}

// ============================================================================
// 4. Classical Etched Brass Optical Portal Lens (Double Ring + Vignette + Glass)
// ============================================================================
vec3 smApplyOpticalBrassLens(vec3 color, SmLensMetrics m, vec3 sphereDir, vec3 sunDir) {
  if (m.outerRing <= 0.001 && m.innerRing <= 0.001 && m.tickMark <= 0.001 && m.bezelGroove <= 0.001 && m.refractHalo <= 0.001 && m.dropShadow <= 0.001 && m.mask <= 0.001) {
    return color;
  }

  vec3 outCol = color;
  outCol *= (1.0 - m.dropShadow * 0.52);

  // Subtle convex optical glass inner-rim vignette + precision watchmaker astrolabe reticle inside lens
  if (m.mask > 0.01) {
    float innerVignette = smoothstep(0.74, 0.98, m.normDist) * m.mask;
    outCol *= mix(1.14, 0.92, innerVignette);
    float reticleRing = 1.0 - smoothstep(0.0022, 0.0070, abs(m.normDist - 0.52));
    float crossHair = max(
      1.0 - smoothstep(0.0020, 0.0068, abs(sin(m.azimuth)) * max(m.normDist, 0.18)),
      1.0 - smoothstep(0.0020, 0.0068, abs(cos(m.azimuth)) * max(m.normDist, 0.18))
    ) * smoothstep(0.24, 0.36, m.normDist) * (1.0 - smoothstep(0.84, 0.91, m.normDist));
    float diagTick = (1.0 - smoothstep(0.0028, 0.0078, abs(cos(m.azimuth * 2.0)) * max(m.normDist, 0.45)))
                   * smoothstep(0.46, 0.50, m.normDist) * (1.0 - smoothstep(0.55, 0.60, m.normDist));
    outCol += vec3(0.96, 0.80, 0.44) * max(reticleRing * 0.16, max(crossHair * 0.14, diagTick * 0.18)) * m.mask;
  }

  if (m.refractHalo > 0.001) {
    float dispPhase = clamp((m.normDist - 0.90) / 0.12, 0.0, 1.0);
    vec3 coolDisp = vec3(0.36, 0.72, 0.98);
    vec3 warmDisp = vec3(0.96, 0.68, 0.32);
    outCol += mix(coolDisp, warmDisp, dispPhase) * m.refractHalo * 0.18;
  }

  if (m.mask > 0.01) {
    float glassArc = smoothstep(0.64, 0.94, m.normDist) * (1.0 - smoothstep(0.94, 0.99, m.normDist));
    float arcHighlight = pow(max(cos(m.azimuth - 2.25), 0.0), 5.5) * glassArc;
    outCol += vec3(0.94, 0.97, 1.0) * arcHighlight * m.mask * 0.16;
  }

  if (m.bezelGroove > 0.001) {
    outCol = mix(outCol, vec3(0.045, 0.030, 0.015), m.bezelGroove * 0.86);
  }

  float metalSheen = 0.50 + 0.50 * cos(m.azimuth * 2.0 - 1.1 + dot(sphereDir, sunDir) * 0.8);
  vec3 brassDark = vec3(0.24, 0.15, 0.055);
  vec3 brassBase = vec3(0.76, 0.56, 0.24);
  vec3 brassHighlight = vec3(1.0, 0.91, 0.62);
  vec3 brassCol = mix(brassDark, brassBase, smoothstep(0.10, 0.72, metalSheen));
  brassCol = mix(brassCol, brassHighlight, smoothstep(0.75, 0.99, metalSheen) * 0.92);

  float etchedMetal = clamp(max(m.outerRing, max(m.innerRing * 0.78, m.tickMark * 0.68)), 0.0, 1.0);
  outCol = mix(outCol, brassCol, etchedMetal * 0.97);

  return outCol;
}

// ============================================================================
// Public Entry Point for surface.js (Exact Signature Preserved)
// ============================================================================
vec3 evalShadowAndMirrorWorld(
  vec3 baseColor,
  vec3 sphereDir,
  vec3 sunDir,
  vec3 viewDir,
  float ndotv,
  float sunElev,
  float terrainSelfShadow,
  float cloudShadowFactor,
  float terminatorBand,
  float oceanMask,
  float elevNorm,
  float slope,
  vec4 fbmMeso,
  vec4 ridgedCliff,
  vec3 tanT,
  vec3 tanB
) {
  float wPhase = uTemporalPhaseW.x;
  float absW = abs(wPhase);
  float lensStr = clamp(uDimensionShift.x, 0.0, 1.0);
  float shadowDrive = clamp(uDimensionShift.y, 0.0, 1.0);
  float mirrorDrive = clamp(uDimensionShift.z, 0.0, 1.0);

  if (absW <= 0.0005 && lensStr <= 0.0005 && shadowDrive <= 0.0005 && mirrorDrive <= 0.0005) {
    return baseColor;
  }

  vec3 uAxis = length(tanT) > 1e-4 ? normalize(tanT) : normalize(cross(abs(sphereDir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), sphereDir));
  vec3 vAxis = length(tanB) > 1e-4 ? normalize(tanB) : cross(sphereDir, uAxis);
  float slopeRef = slope;

  SmLensMetrics lens = smComputeLensMetrics(sphereDir, lensStr);

  float negW = clamp(-wPhase, 0.0, 1.0);
  float posW = clamp(wPhase, 0.0, 1.0);
  float effShadow = max(shadowDrive, smoothstep(0.05, 0.55, posW));
  float effMirrorGlobal = max(mirrorDrive, smoothstep(0.05, 0.92, negW));
  float shadowDominant = step(0.05, posW) * (1.0 - step(0.005, effMirrorGlobal));
  float lensMirrorWeight = lens.mask * mix(0.95, 0.0, shadowDominant);

  vec3 outColor = baseColor;

  if (effShadow > 0.005) {
    outColor = smEvalShadowConflictResidual(
      outColor,
      lens.mask > 0.01 ? lens.lensDir : sphereDir,
      sunDir,
      viewDir,
      uAxis,
      vAxis,
      ndotv,
      sunElev,
      terrainSelfShadow,
      cloudShadowFactor,
      terminatorBand,
      oceanMask,
      elevNorm,
      slope,
      fbmMeso,
      effShadow,
      lens.mask
    );
  }

  if (effMirrorGlobal > 0.005 || lensMirrorWeight > 0.005) {
    float stainPot = smSampleCoffeeStainPotential(sphereDir, oceanMask, elevNorm);

    float tearThreshold = effMirrorGlobal * 1.18 - 0.17;
    float signedDist = tearThreshold - stainPot;

    float edgeW = mix(0.008, 0.014, fbmMeso.x);
    float tearHoleMask = smoothstep(-edgeW, edgeW, signedDist);
    float activeTearEnv = smoothstep(0.02, 0.12, effMirrorGlobal) * (1.0 - smoothstep(0.88, 0.98, effMirrorGlobal));

    float seepZone = exp(-pow((signedDist + 0.036) / 0.042, 2.0)) * activeTearEnv * (1.0 - tearHoleMask);
    if (seepZone > 0.002) {
      float seepGate = 1.0 - lens.mask * 0.85;
      vec3 coffeeTint = outColor * vec3(0.56, 0.42, 0.28) + vec3(0.018, 0.008, 0.004);
      outColor = mix(outColor, coffeeTint, clamp(seepZone * 0.58 * seepGate, 0.0, 0.65));
    }

    float mirrorMix = max(tearHoleMask, lensMirrorWeight);
    if (mirrorMix > 0.004) {
      float interiorDepth = mix(0.050, 0.016, smoothstep(0.75, 1.0, effMirrorGlobal));
      interiorDepth = max(interiorDepth, lens.mask * 0.038);

      vec3 mirrorCol = smEvalParallaxMirrorWorld(
        lens.mask > 0.01 ? lens.lensDir : sphereDir,
        sunDir,
        viewDir,
        uAxis,
        vAxis,
        interiorDepth,
        fbmMeso
      );

      if (activeTearEnv > 0.01 && tearHoleMask > 0.02) {
        vec3 sunTan = sunDir - sphereDir * dot(sunDir, sphereDir);
        vec3 sDir = length(sunTan) > 1e-4 ? normalize(sunTan) : uAxis;
        float probeNear = smSampleCoffeeStainPotential(normalize(sphereDir + sDir * 0.022), oceanMask, elevNorm);
        float probeFar  = smSampleCoffeeStainPotential(normalize(sphereDir + sDir * 0.048), oceanMask, elevNorm);
        float occlNear = 1.0 - smoothstep(-edgeW, edgeW, tearThreshold - probeNear);
        float occlFar  = 1.0 - smoothstep(-edgeW, edgeW, tearThreshold - probeFar);
        float lipProx = 1.0 - smoothstep(0.0, 0.13, signedDist);
        float dropShadow = clamp((occlNear * 0.74 + occlFar * 0.44) * lipProx, 0.0, 1.0) * activeTearEnv * (1.0 - lens.mask * 0.85);
        mirrorCol = mix(mirrorCol, mirrorCol * vec3(0.14, 0.13, 0.20), dropShadow * 0.88);
      }

      mirrorCol += vec3(0.20, 0.075, 0.050) * pow(clamp(1.0 - ndotv, 0.0, 1.0), 3.6) * (0.14 + 0.04 * slopeRef);
      outColor = mix(outColor, mirrorCol, clamp(mirrorMix, 0.0, 1.0));
    }

    if (activeTearEnv > 0.005) {
      float seamGate = 1.0 - lens.mask * 0.75;
      float charredLip = exp(-pow((signedDist + 0.009) / 0.0068, 2.0)) * activeTearEnv;
      float crimsonBevel = exp(-pow((signedDist + 0.0005) / 0.0044, 2.0)) * activeTearEnv;
      float veinBreak = psRidgedFbm3D(sphereDir * 38.0 + vec3(uTime * 0.03, -uTime * 0.02, 1.9));
      float kintsugiLine = exp(-pow((signedDist - 0.0032) / 0.0019, 2.0))
                         * (0.30 + 0.90 * veinBreak)
                         * (0.45 + 0.55 * smoothstep(0.20, 0.82, ridgedCliff.x))
                         * activeTearEnv;

      outColor = mix(outColor, vec3(0.070, 0.032, 0.016), clamp(charredLip * 0.84 * seamGate, 0.0, 0.85));
      outColor = mix(outColor, vec3(0.24, 0.032, 0.028), clamp(crimsonBevel * 0.66 * seamGate, 0.0, 0.70));
      outColor += vec3(1.0, 0.80, 0.34) * kintsugiLine * 0.86 * seamGate;
      outColor += vec3(1.0, 0.95, 0.80) * pow(clamp(kintsugiLine, 0.0, 1.0), 2.6) * 0.34 * seamGate;
    }
  }

  outColor = smApplyOpticalBrassLens(outColor, lens, sphereDir, sunDir);

  return outColor;
}
`;
