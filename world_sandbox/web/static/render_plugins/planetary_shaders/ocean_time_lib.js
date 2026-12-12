/**
 * Temporal Ocean 3.0 — Unified 4-Component Geographic Temporal Field T(p)
 * & Four-Direction Independent Visual Grammar (Step 3B).
 *
 * Designed for direct injection into `surface.js` via `${GLSL_OCEAN_TIME_LIB}`
 * immediately after `${GLSL_NOISE_LIB}`, `${GLSL_TEMPORAL_FIELD_LIB}`, and the
 * global texture uniforms (`uAlbedoMap`, `uBiomeMaskMap`).
 *
 * Strict invariants:
 * - Zero new `uniform sampler2D` declarations (reuses existing bound `uAlbedoMap` / `uBiomeMaskMap`).
 * - Zero open-ocean FBM noise rings, moldy blotches, or uniform Voronoi pool-nets.
 * - `Curl Noise` is used strictly for subtle water current advection, never for surface patterns.
 * - 6-layer raymarching is converged locally to coastal shelves / anomaly zones only.
 * - Strict land & inland-lake isolation (`oceanMask * (1.0 - inlandLakeMask)`).
 * - Zero IP-specific terminology.
 */

export const GLSL_OCEAN_TIME_LIB = /* glsl */ `
// ---------------------------------------------------------------------------
// Temporal Ocean 3.0 — Spherical Basis, Unified T(p) Field & Coastal Shelf
// ---------------------------------------------------------------------------

// Debug false-colour switch (0 = off). 1: shelf/depth/liquid, 2: memory/future/freeze,
// 3: raw bathymetry heat. Lets the coastal gate be inspected instead of guessed at.
uniform float uDebugView;

// Signed shortest angular longitude offset in [-PI, PI] relative to anchorLonRad.
float otEvalDeltaLon(vec3 sphereDir, float anchorLonRad) {
  float lonRad = atan(sphereDir.x, sphereDir.z);
  float dLon = lonRad - anchorLonRad;
  return atan(sin(dLon), cos(dLon));
}

// Orthonormal tangent basis (east, north) on the unit sphere, pole-safe.
void otSphereTangentBasis(vec3 sphereDir, out vec3 tangentE, out vec3 tangentN) {
  vec3 upAxis = abs(sphereDir.y) < 0.985 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  tangentE = normalize(cross(upAxis, sphereDir));
  tangentN = normalize(cross(sphereDir, tangentE));
}

// Wrap-safe spherical direction -> equirectangular UV (matches surface.js safeEqUv).
vec2 otSphereToEqUv(vec3 dir) {
  float lonRad = atan(dir.x, dir.z);
  float latRad = asin(clamp(dir.y, -1.0, 1.0));
  return vec2(
    fract(lonRad * 0.15915494 + 0.5),
    clamp(latRad * 0.31830989 + 0.5, 0.001, 0.999)
  );
}

// Clean continental land occupancy [0..1] from existing bound 4K uAlbedoMap & uBiomeMaskMap.
float otSampleLandOccupancy(vec3 dir) {
  vec2 uv = otSphereToEqUv(dir);
  if (uHasBiomeMaskMap > 0.5) {
    vec4 bio = texture2D(uBiomeMaskMap, uv);
    float bioLand = smoothstep(0.14, 0.40, bio.r + bio.g + bio.b * 0.90);
    if (bioLand > 0.01) {
      return bioLand;
    }
  }
  vec3 alb = texture2D(uAlbedoMap, uv).rgb;
  float landChroma = (alb.r * 0.54 + alb.g * 0.66) - alb.b * 0.96;
  return smoothstep(0.032, 0.15, landChroma);
}

// 3-tap coastal silhouette & shelf contour extractor from real planetary continent maps.
// Returns vec2(landFill, coastEdge).
vec2 otSampleCoastContour(vec3 dir, vec3 tE, vec3 tN, float eps) {
  float c0 = otSampleLandOccupancy(dir);
  float cE = otSampleLandOccupancy(normalize(dir + tE * eps));
  float cN = otSampleLandOccupancy(normalize(dir + tN * eps));
  float grad = length(vec2(cE - c0, cN - c0));
  float edge = smoothstep(0.035, 0.20, grad);
  return vec2(c0, edge);
}

// True coastal / continental-shelf proximity mask [0..1].
// Ensures underwater strata & future coastline echoes ONLY appear near real coasts/islands,
// keeping the open deep ocean 100% pure and fast (60fps).
float otEvalCoastalShelfMask(vec3 dir, vec3 tE, vec3 tN, float bathyDepth) {
  float depthBand = 1.0 - smoothstep(0.02, 0.32, bathyDepth);
  if (depthBand < 0.005) {
    return 0.0;
  }
  float r1 = 0.018;
  float r2 = 0.048;
  float nearLand = max(
    max(otSampleLandOccupancy(normalize(dir + tE * r1)), otSampleLandOccupancy(normalize(dir - tE * r1))),
    max(otSampleLandOccupancy(normalize(dir + tN * r1)), otSampleLandOccupancy(normalize(dir - tN * r1)))
  );
  float midLand = max(
    max(otSampleLandOccupancy(normalize(dir + tE * r2)), otSampleLandOccupancy(normalize(dir - tE * r2))),
    max(otSampleLandOccupancy(normalize(dir + tN * r2)), otSampleLandOccupancy(normalize(dir - tN * r2)))
  );
  float landProx = smoothstep(0.035, 0.34, max(nearLand, midLand * 0.90));
  return clamp(depthBand * landProx, 0.0, 1.0);
}

// Unified 4-Component Geographic Temporal Field:
// T(p) = [deltaTau(p), flowRate(p), futureUncertainty(p), memoryDensity(p)]^T
// Smoothly driven by continuous spherical projection (u = p . E0, v = p . N0)
// without any square/rectangular zone seams.
struct OceanTemporalField4 {
  float deltaTau;   // Time offset: <0 West (past), >0 East (future)
  float flowRate;   // Flow/wave speed: 0 North (stasis), <1 West, >1 East
  float futureH;    // Uncollapsed future possibility weight (East)
  float memoryM;    // Sedimented memory density (West)
  float freezeW;    // North stasis weight [0..1]
  float mirageW;    // South timeless mirage weight [0..1]
};

OceanTemporalField4 otEvalTemporalField4(vec3 p, TemporalFieldSample tfSurf, vec4 temporalAnchor) {
  OceanTemporalField4 T;
  vec3 anchorDir = length(temporalAnchor.xyz) > 1e-4
    ? normalize(temporalAnchor.xyz)
    : vec3(sin(temporalAnchor.w), 0.0, cos(temporalAnchor.w));
  vec3 anchorE, anchorN;
  otSphereTangentBasis(anchorDir, anchorE, anchorN);

  // Continuous spherical projection (u = p . E0, v = p . N0) + smooth deltaLon
  float uProj = dot(p, anchorE);
  float vProj = dot(p, anchorN);
  float deltaLon = otEvalDeltaLon(p, temporalAnchor.w);
  float sinDLon = sin(deltaLon);
  float eqBand = smoothstep(0.08, 0.42, length(p.xz));

  // Smooth C-infinity directional weights (zero square partitions)
  float wWestGeo = smoothstep(-0.06, -0.52, mix(sinDLon, uProj, 0.35)) * eqBand;
  float wEastGeo = smoothstep(0.06, 0.52, mix(sinDLon, uProj, 0.35)) * eqBand;
  float wNorthGeo = smoothstep(0.62, 0.86, max(p.y, vProj * 0.85 + p.y * 0.15));
  float wSouthGeo = smoothstep(-0.50, -0.80, p.y);

  float wPastZone = (abs(tfSurf.regimeCode - 1.0) < 0.4) ? tfSurf.zoneWeight : 0.0;
  float wFutureZone = (abs(tfSurf.regimeCode - 2.0) < 0.4) ? tfSurf.zoneWeight : 0.0;
  float wSouthZone = (abs(tfSurf.regimeCode - 4.0) < 0.4) ? tfSurf.zoneWeight : 0.0;

  T.memoryM = clamp(max(wPastZone, max(tfSurf.echoDepth, wWestGeo * 0.92)), 0.0, 1.0);
  T.futureH = clamp(max(wFutureZone, max(tfSurf.prismAmp, wEastGeo * 0.92)), 0.0, 1.0);
  T.freezeW = clamp(max(tfSurf.freezeWeight, wNorthGeo * 0.88), 0.0, 1.0);
  T.mirageW = clamp(max(wSouthZone, wSouthGeo * 0.86), 0.0, 1.0);

  T.deltaTau = T.futureH - T.memoryM;
  float baseRate = mix(1.0, 0.45, T.memoryM);
  baseRate = mix(baseRate, 1.65, T.futureH);
  T.flowRate = baseRate * (1.0 - smoothstep(0.05, 0.85, T.freezeW));
  return T;
}

// Divergence-free 2D tangent-plane Curl-Noise velocity (strictly for subtle flow advection).
vec2 otCurlFlowVelocity(vec3 p, vec3 tE, vec3 tN, float scale, float tShift) {
  float eps = 0.014;
  vec3 tVec = vec3(tShift * 0.12, -tShift * 0.06, tShift * 0.10);
  float psiE = psNoise3D(normalize(p + tE * eps) * scale + tVec);
  float psiW = psNoise3D(normalize(p - tE * eps) * scale + tVec);
  float psiN = psNoise3D(normalize(p + tN * eps) * scale + tVec);
  float psiS = psNoise3D(normalize(p - tN * eps) * scale + tVec);
  float dPsi_dE = (psiE - psiW) / (2.0 * eps);
  float dPsi_dN = (psiN - psiS) / (2.0 * eps);
  return vec2(dPsi_dN, -dPsi_dE);
}

// ---------------------------------------------------------------------------
// 1) Wave Time & Amplitude Modulation: evalOceanWaveTimeMod
//    Returns vec2(waveSpeedScale, waveAmpScale)
//    North Stasis: waveSpeedScale -> 0.0 (waves & flow completely frozen),
//    while gentle glassy static wave facet normals remain so sun specular glides with camera.
// ---------------------------------------------------------------------------
vec2 evalOceanWaveTimeMod(vec3 sphereDir, TemporalFieldSample tfSurf, vec4 temporalAnchor) {
  if (uTemporalGlobal.x < 0.5) {
    return vec2(1.0, 1.0);
  }

  OceanTemporalField4 T = otEvalTemporalField4(sphereDir, tfSurf, temporalAnchor);
  float waveSpeedScale = T.flowRate;
  float waveAmpScale = mix(1.0, 0.28, T.freezeW);
  return vec2(waveSpeedScale, waveAmpScale);
}

// ---------------------------------------------------------------------------
// 2) Temporal Ocean 3.0 Composite: evalOceanTimeComposite
// ---------------------------------------------------------------------------
vec3 evalOceanTimeComposite(
  vec3 baseColor,
  vec3 sphereDir,
  vec3 V,
  vec3 oceanNormal,
  float NdotV,
  float dayMask,
  float oceanMask,
  float inlandLakeMask,
  float foamMask,
  vec4 fbmMeso,
  vec4 ridgedCliff,
  TemporalFieldSample tfSurf,
  vec4 temporalAnchor,
  float uTime,
  float uCameraAlt
) {
  if (uTemporalGlobal.x < 0.5) {
    return baseColor;
  }

  // Strict identity fast-path on land & inland lakes
  float openSea = clamp(oceanMask * (1.0 - inlandLakeMask), 0.0, 1.0);
  if (openSea < 0.005) {
    return baseColor;
  }

  vec3 col = baseColor;

  float obsReveal = clamp(uObserverFilter.w, 0.0, 1.0);
  float unfiltered = clamp(uObserverFilter.z, 0.0, 1.0);
  float liminal = clamp(uObserverFilter.y, 0.0, 1.0);
  float revealDrive = clamp(max(obsReveal, max(unfiltered * 0.94, liminal * 0.45)), 0.0, 1.0);
  float revealCurve = mix(0.34, 1.0, smoothstep(0.08, 0.82, revealDrive));

  float clampedNdotV = clamp(NdotV, 0.001, 1.0);
  float fresnelEdge = pow(1.0 - clampedNdotV, 3.6);
  float lookInFactor = pow(clampedNdotV, 0.52);
  float lightGate = mix(0.35, 1.0, dayMask);
  float altRefine = 1.0 - smoothstep(5.0, 18.0, uCameraAlt);

  vec3 tangentE, tangentN;
  otSphereTangentBasis(sphereDir, tangentE, tangentN);

  // True Snell refraction ray into water (eta = 1.0 / 1.333 = 0.75)
  vec3 R_in = refract(-V, oceanNormal, 0.75);
  vec3 refrDir = length(R_in) > 1e-4 ? normalize(R_in) : -V;
  float refrNormalComp = max(abs(dot(refrDir, sphereDir)), 0.25);
  vec2 parallaxDir = clamp(
    vec2(dot(refrDir, tangentE), dot(refrDir, tangentN)) / refrNormalComp,
    vec2(-2.0),
    vec2(2.0)
  );

  OceanTemporalField4 T = otEvalTemporalField4(sphereDir, tfSurf, temporalAnchor);
  float tEff = tfSurf.effectiveTime;
  float carrier = max(uTemporalTuning.x, 0.0);
  float prismGain = max(uTemporalTuning.w, 0.0);

  // Bathymetry & true coastal shelf mask (open deep sea has shelfMask == 0)
  float bathyDepth = clamp((uSeaLevel - vElevNorm) / max(uSeaLevel, 0.05), 0.0, 1.0);
  float shelfMask = otEvalCoastalShelfMask(sphereDir, tangentE, tangentN, bathyDepth);

  float liquidSea = openSea * (1.0 - foamMask * 0.75) * (1.0 - smoothstep(0.15, 0.82, T.freezeW));

  if (uDebugView > 0.5) {
    if (uDebugView < 1.5) {
      return vec3(clamp(shelfMask, 0.0, 1.0), clamp(bathyDepth, 0.0, 1.0), clamp(liquidSea, 0.0, 1.0));
    }
    if (uDebugView < 2.5) {
      return vec3(clamp(T.memoryM, 0.0, 1.0), clamp(T.futureH, 0.0, 1.0), clamp(T.freezeW, 0.0, 1.0));
    }
    if (uDebugView > 3.5) {
      // Mode 4: R = geographic west weight, G = geographic east weight, B = remapped sin(dLon).
      vec3 aDir = length(temporalAnchor.xyz) > 1e-4
        ? normalize(temporalAnchor.xyz)
        : vec3(sin(temporalAnchor.w), 0.0, cos(temporalAnchor.w));
      vec3 aE, aN;
      otSphereTangentBasis(aDir, aE, aN);
      float sinDLon = sin(otEvalDeltaLon(sphereDir, temporalAnchor.w));
      float uProj = dot(sphereDir, aE);
      float eqBand = smoothstep(0.08, 0.42, length(sphereDir.xz));
      float mixProj = mix(sinDLon, uProj, 0.35);
      float wWest = smoothstep(-0.06, -0.52, mixProj) * eqBand;
      float wEast = smoothstep(0.06, 0.52, mixProj) * eqBand;
      return vec3(clamp(wWest, 0.0, 1.0), clamp(wEast, 0.0, 1.0), clamp(sinDLon * 0.5 + 0.5, 0.0, 1.0));
    }
    float heat = clamp(1.0 - bathyDepth * 6.0, 0.0, 1.0);
    return vec3(heat, heat * heat, 1.0 - heat);
  }

  // -------------------------------------------------------------------------
  // A) Local Coastal Raymarched Memory Strata (West) & Coherent Futures (East)
  //    Strictly converged to coastal shelves & island margins (shelfMask > 0.01).
  //    Open deep ocean remains 100% pure, deep, and free of noise rings/nets!
  // -------------------------------------------------------------------------
  if (liquidSea > 0.005 && carrier > 0.005 && shelfMask > 0.01 && altRefine > 0.01) {
    // Subtle Curl-Noise current advection (only perturbs coastal sediment drift, never draws patterns)
    vec2 curlAdv = otCurlFlowVelocity(sphereDir, tangentE, tangentN, 3.2, tEff * 0.04) * 0.005;

    // 1) WEST SEA (PAST / MEMORY STRATA):
    //    4-5 suspended underwater sedimented coastline contour terraces & sunken ruin echoes
    //    attenuated by Beer-Lambert law C(d) = C0 * exp(-sigma_a * d).
    if (T.memoryM > 0.01) {
      vec3 pastAccum = vec3(0.0);
      vec3 sigmaPast = vec3(19.0, 13.0, 9.0);
      for (int k = 0; k < 5; k++) {
        float fk = (float(k) + 0.5) / 5.0;
        float d_k = mix(0.004, 0.028, fk);
        vec3 trans = exp(-sigmaPast * d_k);

        vec2 pOff = parallaxDir * (d_k * 1.45) + curlAdv * (0.35 + fk * 0.65);
        vec3 sliceDir = normalize(sphereDir + tangentE * pOff.x + tangentN * pOff.y);
        vec3 pastSampleDir = normalize(
          sliceDir + tangentE * (fk * 0.024) + tangentN * (sin(fk * 2.4) * 0.004)
        );
        vec2 coastInfo = otSampleCoastContour(pastSampleDir, tangentE, tangentN, mix(0.0070, 0.0140, fk));

        // Tiered bathymetric sedimented paleocoastline contours around sunken island shelves
        float tierDepth = 0.014 + fk * 0.056;
        float bathyContour = 1.0 - smoothstep(0.0, 0.024, abs(bathyDepth - tierDepth));
        float contourSignal = max(coastInfo.y, bathyContour * 0.92);

        vec3 tierCol = mix(vec3(0.14, 0.60, 0.70), vec3(0.82, 0.58, 0.22), pow(fk, 0.72));
        vec3 lineCol = mix(vec3(0.48, 0.94, 0.98), vec3(1.00, 0.82, 0.36), pow(fk, 0.60));
        pastAccum += (tierCol * coastInfo.x * 0.30 + lineCol * contourSignal * 1.35) * trans;
      }
      float pastWeight = T.memoryM * shelfMask * liquidSea * revealCurve * lightGate * altRefine * (0.60 + 0.40 * lookInFactor);
      col += pastAccum * carrier * pastWeight * 1.35;
    }

    // 2) EAST SEA (FUTURE / UNCOLLAPSED POSSIBILITIES):
    //    Coherent wavefront psi = psi1 + psi2 driving 3 diverging future coastline
    //    afterimages near real eastern coasts/islands (zero Voronoi pool-net!).
    if (T.futureH > 0.01 && prismGain > 0.005) {
      vec3 futureAccum = vec3(0.0);
      float viewPhase = dot(V, tangentE) * 4.5 + dot(V, tangentN) * 2.2;

      for (int k = 0; k < 3; k++) {
        float fk = float(k) / 2.0; // 0.0, 0.5, 1.0 -> 3 diverging branches
        float branchSign = (k == 0) ? -1.0 : ((k == 1) ? 0.25 : 1.0);
        float d_k = mix(0.005, 0.020, fk);
        vec3 trans = exp(-vec3(20.0, 8.5, 5.5) * d_k);

        vec2 pOff = parallaxDir * (d_k * 1.40) + curlAdv * 0.35;
        vec3 sliceDir = normalize(sphereDir + tangentE * pOff.x + tangentN * pOff.y);
        float divergeAngle = branchSign * (0.008 + 0.006 * sin(viewPhase + fk * 1.8));
        vec3 futureSampleDir = normalize(
          sliceDir
          - tangentE * (0.006 + fk * 0.009)
          + tangentN * divergeAngle
        );

        vec2 fCoast = otSampleCoastContour(futureSampleDir, tangentE, tangentN, 0.0105);

        float futureShoreDist = 0.018 + fk * 0.028 + 0.008 * sin(viewPhase + dot(sliceDir, tangentN) * 28.0 + fk * 2.1);
        float bathyGhost = 1.0 - smoothstep(0.0, 0.010, abs(bathyDepth - futureShoreDist));
        float ghostLine = max(fCoast.y * 1.15, bathyGhost * 0.90);

        float psi1 = cos(bathyDepth * 85.0 - tEff * 1.25 + viewPhase + float(k) * 1.15);
        float psi2 = cos(bathyDepth * 116.0 + dot(sliceDir, tangentN) * 34.0 - viewPhase * 0.70);
        float psiCoherence = clamp(0.25 * (psi1 + psi2) * (psi1 + psi2), 0.0, 1.0);

        vec3 branchCol = mix(vec3(0.34, 0.94, 1.0), vec3(1.00, 0.88, 0.48), fk * 0.72);
        futureAccum += branchCol * ghostLine * (0.48 + 0.52 * psiCoherence) * trans;
      }
      float futureWeight = T.futureH * prismGain * shelfMask * liquidSea * revealCurve * lightGate * altRefine * (0.52 + 0.48 * lookInFactor);
      col += futureAccum * carrier * futureWeight * 0.88;
    }
  }

  // -------------------------------------------------------------------------
  // B) North Sea Frozen Stasis (stasis_asymptote, regimeCode == 3)
  //    100% motionless frozen water & subsurface structure (ZERO uTime/tEff!)
  //    + sparse long-distance directional glacial stress-fracture cracks.
  //    (Camera motion glides sun specular via static frozen oceanNormal in surface.js)
  // -------------------------------------------------------------------------
  if (T.freezeW > 0.01 && openSea > 0.005) {
    float fw = T.freezeW * openSea;
    float staticSeed = 1.37;

    vec3 deepGlacialBody = mix(vec3(0.015, 0.072, 0.160), vec3(0.042, 0.170, 0.295), 1.0 - smoothstep(0.0, 0.35, bathyDepth));

    vec3 pStatic = sphereDir * 14.0 + vec3(staticSeed, -0.82, 2.14);
    float warpA = psNoise3D(pStatic * 0.45) - 0.5;
    float stressCoord1 = dot(sphereDir, normalize(vec3(0.82, 0.18, 0.54))) * 24.0 + warpA * 2.2;
    float stressCoord2 = dot(sphereDir, normalize(vec3(-0.46, 0.24, 0.85))) * 18.0 - warpA * 1.8;

    float crackLine1 = 1.0 - smoothstep(0.0, 0.024, abs(sin(stressCoord1)));
    float crackLine2 = 1.0 - smoothstep(0.0, 0.020, abs(sin(stressCoord2)));
    float crackGate1 = smoothstep(0.54, 0.72, psNoise3D(sphereDir * 6.5 + vec3(3.1, 1.4, -2.2)));
    float crackGate2 = smoothstep(0.58, 0.76, psNoise3D(sphereDir * 5.2 + vec3(-1.8, 4.3, 2.7)));
    float longCracks = clamp(crackLine1 * crackGate1 + crackLine2 * crackGate2 * 0.78, 0.0, 1.0);

    vec3 subCrackDir = normalize(sphereDir + (tangentE * parallaxDir.x + tangentN * parallaxDir.y) * 0.014);
    float subWarp = psNoise3D(subCrackDir * 7.0 + vec3(staticSeed)) - 0.5;
    float subCrack = (1.0 - smoothstep(0.0, 0.045, abs(sin(dot(subCrackDir, normalize(vec3(0.82, 0.18, 0.54))) * 24.0 + subWarp * 2.2)))) * crackGate1;

    vec3 crackSurfaceCol = vec3(0.92, 0.98, 1.0) * longCracks * 0.70;
    vec3 crackDeepCol = vec3(0.26, 0.70, 0.94) * subCrack * 0.30 * lookInFactor;
    vec3 frostFresnel = vec3(0.68, 0.88, 0.98) * fresnelEdge * 0.36;

    vec3 stasisSea = mix(col * vec3(0.68, 0.86, 1.04), deepGlacialBody + col * 0.45, 0.44 * lookInFactor)
      + (crackSurfaceCol + crackDeepCol + frostFresnel) * lightGate;

    col = mix(col, stasisSea, clamp(fw * mix(0.55, 0.90, revealCurve), 0.0, 0.90));
  }

  // -------------------------------------------------------------------------
  // C) South Sea Timeless Mirage (non_physical_frame_gated, regimeCode == 4)
  //    Strictly grazing-angle horizon-only alabaster architectural mirage.
  //    Uses smooth spherical horizon normal (sphereDir) so wave ripples NEVER speckle it,
  //    and projects in view-horizon angular space so approaching NEVER converges it.
  // -------------------------------------------------------------------------
  if (T.mirageW > 0.01 && openSea > 0.005) {
    float horizonNdotV = clamp(dot(sphereDir, V), 0.001, 1.0);
    float grazing = smoothstep(0.22, 0.04, horizonNdotV);
    float mv = clamp(max(tfSurf.mirageVis, revealCurve * 0.95 * T.mirageW), 0.0, 1.0);
    float mirageGate = T.mirageW * openSea * mv;

    if (grazing > 0.005 && mirageGate > 0.005) {
      float viewAzim = atan(dot(-V, tangentE), dot(-V, tangentN));
      float hNorm = clamp((0.22 - horizonNdotV) / 0.18, 0.0, 1.0);

      // Clean alabaster architectural colonnade / stepped monolith silhouettes along the horizon
      float cellA = fract(viewAzim * 8.0);
      float towerA = smoothstep(0.24, 0.30, cellA) * (1.0 - smoothstep(0.70, 0.76, cellA));
      float hTowerA = 0.42 + 0.42 * fract(sin(floor(viewAzim * 8.0) * 12.9898) * 43758.5453);

      float cellB = fract(viewAzim * 18.0 + 0.35);
      float towerB = smoothstep(0.30, 0.36, cellB) * (1.0 - smoothstep(0.64, 0.70, cellB));
      float hTowerB = 0.32 + 0.52 * fract(sin(floor(viewAzim * 18.0 + 0.35) * 78.233) * 19341.123);

      float silA = towerA * (1.0 - smoothstep(hTowerA - 0.05, hTowerA, hNorm)) * smoothstep(0.12, 0.28, hNorm);
      float silB = towerB * (1.0 - smoothstep(hTowerB - 0.05, hTowerB, hNorm)) * smoothstep(0.16, 0.30, hNorm);
      float alabasterSil = clamp(max(silA, silB * 0.90), 0.0, 1.0);

      vec3 horizonMistCol = vec3(0.88, 0.90, 0.92);
      vec3 alabasterCol = vec3(1.00, 0.97, 0.91);
      float mistBand = smoothstep(0.05, 0.65, hNorm);

      vec3 mirageLight = mix(col, horizonMistCol * 0.72 * lightGate, grazing * mistBand * 0.55 * mirageGate);
      mirageLight = mix(mirageLight, alabasterCol * 0.96 * lightGate, grazing * alabasterSil * 0.88 * mirageGate);
      col = mirageLight;
    }
  }

  return col;
}
`;
