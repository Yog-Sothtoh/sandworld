/** Physical Rayleigh + Mie atmosphere scattering shell & procedural cloud layer shaders. */

import * as THREE from "three";
import { GLSL_NOISE_LIB } from "./noise_lib.js";
import { GLSL_TEMPORAL_FIELD_LIB } from "./surface.js";
import { _resolveVec3, createTemporalUniforms } from "./uniforms.js";

// ---------------------------------------------------------------------------
// 2. Physical Rayleigh + Mie Atmospheric Scattering Shell (BackSide + FrontSide)
//    v2.0: Mirror-Fold Abyssal Indigo/Bronze Dome (W<0) & Eccentric 3-Layer Ghost
//    Planetary Umbra Shells in Space (W>0), with 100% zero-regression at W=0.
// ---------------------------------------------------------------------------
const ATMO_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const ATMO_BACKSIDE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform float uAtmosphereRadius;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform float uCameraAlt;
uniform float uTime;
uniform vec4 uTemporalPhaseW;
uniform vec4 uTemporalAnchor;
uniform vec4 uTemporalFx2;
uniform vec4 uTemporalCarrier;
uniform vec4 uDimensionShift;
uniform vec4 uAugurLens;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;

${GLSL_NOISE_LIB}

const int VIEW_STEPS = 6;
const int LIGHT_STEPS = 3;

void main() {
  vec3 ro = uCameraPos;
  vec3 rd = normalize(vWorldPos - ro);
  vec3 sunDir = normalize(uSunDir);

  float Rplanet = uPlanetRadius;
  float Ratmo = max(uAtmosphereRadius, Rplanet * 1.02);
  float H_atmo = Ratmo - Rplanet;

  vec2 atmoHit = psRaySphere(ro, rd, uPlanetCenter, Ratmo);
  if (atmoHit.x > atmoHit.y || atmoHit.y < 0.0) {
    discard;
  }

  float tStart = max(atmoHit.x, 0.0);
  float tEnd = atmoHit.y;

  vec2 planetHit = psRaySphere(ro, rd, uPlanetCenter, Rplanet * 0.998);
  bool hitsPlanet = (planetHit.x < planetHit.y && planetHit.x > 0.0);
  if (hitsPlanet) {
    tEnd = min(tEnd, planetHit.x);
  }

  float segLen = max(tEnd - tStart, 0.0);
  if (segLen <= 1e-4) {
    discard;
  }

  float H_R = H_atmo * 0.21;
  float H_M = H_atmo * 0.10;

  float mirrorAmt = clamp(max(uDimensionShift.z, smoothstep(0.12, 0.95, max(-uTemporalPhaseW.x, 0.0))), 0.0, 1.0);
  float shadowAmt = clamp(max(uDimensionShift.y, smoothstep(0.08, 0.65, max(uTemporalPhaseW.x, 0.0))), 0.0, 1.0);

  float invScale = 1.0 / max(H_atmo, 1e-3);
  vec3 betaR = mix(vec3(0.15, 0.58, 2.15), vec3(0.06, 0.24, 1.48), mirrorAmt) * invScale;
  vec3 betaM = mix(vec3(0.28, 0.29, 0.31), vec3(0.62, 0.20, 0.05), mirrorAmt) * invScale;

  float stepSize = segLen / float(VIEW_STEPS);
  float optDepthR = 0.0;
  float optDepthM = 0.0;
  vec3 sumR = vec3(0.0);
  vec3 sumM = vec3(0.0);
  float avgSunDot = 0.0;

  for (int i = 0; i < VIEW_STEPS; i++) {
    float t = tStart + (float(i) + 0.5) * stepSize;
    vec3 samplePos = ro + rd * t;
    float h = max(length(samplePos - uPlanetCenter) - Rplanet, 0.0);

    float densR = exp(-h / H_R) * stepSize;
    float densM = exp(-h / H_M) * stepSize;
    optDepthR += densR;
    optDepthM += densM;

    vec2 sunHit = psRaySphere(samplePos, sunDir, uPlanetCenter, Ratmo);
    float sunLen = max(sunHit.y, 0.0);
    float sunStep = sunLen / float(LIGHT_STEPS);
    float sunOptR = 0.0;
    float sunOptM = 0.0;

    for (int j = 0; j < LIGHT_STEPS; j++) {
      vec3 sp = samplePos + sunDir * ((float(j) + 0.5) * sunStep);
      float sh = max(length(sp - uPlanetCenter) - Rplanet, 0.0);
      sunOptR += exp(-sh / H_R) * sunStep;
      sunOptM += exp(-sh / H_M) * sunStep;
    }

    vec3 sampleDir = normalize(samplePos - uPlanetCenter);
    float sunDot = dot(sampleDir, sunDir);
    avgSunDot += sunDot;
    float terminatorFade = smoothstep(-0.22, 0.14, sunDot);

    vec3 tau = betaR * (optDepthR + sunOptR) + betaM * 1.15 * (optDepthM + sunOptM);
    vec3 attenuation = exp(-tau) * terminatorFade;

    sumR += densR * attenuation;
    sumM += densM * attenuation;
  }
  avgSunDot /= float(VIEW_STEPS);

  float cosTheta = dot(rd, sunDir);
  float phaseR = psRayleighPhase(cosTheta);
  float phaseM = psMiePhase(cosTheta, 0.78);

  vec3 sunIntensity = mix(vec3(23.5, 21.5, 20.5), vec3(13.5, 9.2, 10.5), mirrorAmt);
  vec3 scatter = (sumR * betaR * phaseR + sumM * betaM * phaseM) * sunIntensity;

  float terminatorBand = exp(-pow((avgSunDot + 0.01) * 5.8, 2.0));
  vec3 termHue = mix(vec3(1.44, 0.58, 0.18), vec3(1.42, 0.36, 0.08), mirrorAmt);
  vec3 amberScatter = termHue * terminatorBand * (0.38 + 0.52 * phaseM);
  scatter += amberScatter * clamp(optDepthR * 0.52, 0.0, 0.65);

  float insideFactor = 1.0 - smoothstep(H_atmo * 0.25, H_atmo * 2.4, uCameraAlt);
  float limbBoost = hitsPlanet ? mix(0.42, 0.96, insideFactor) : 1.32;
  scatter *= limbBoost;

  // Mirror-Fold 2.0: Spatially separated abyssal indigo outer crown + warm antique bronze-crimson inner terminator glow
  if (mirrorAmt > 0.001) {
    float limbArc = hitsPlanet ? mix(0.24, 0.68, insideFactor) : 1.0;
    float opticalEnv = clamp(1.0 - exp(-optDepthR * 1.15), 0.0, 1.0);
    vec3 abyssIndigo = vec3(0.014, 0.054, 0.215);
    vec3 bronzeEmber = vec3(0.86, 0.27, 0.055);
    float emberZone = smoothstep(0.18, 0.80, terminatorBand * 0.95 + phaseM * 0.32);
    vec3 mirrorSky = mix(abyssIndigo, bronzeEmber, emberZone) * opticalEnv * (0.64 + 0.56 * limbArc);
    float scatterLuma = dot(scatter, vec3(0.2126, 0.7152, 0.0722));
    vec3 coolBase = vec3(0.018, 0.056, 0.21) * (0.35 + scatterLuma * 0.85);
    vec3 warmEdge = vec3(0.90, 0.28, 0.06) * (0.32 + scatterLuma * 0.92);
    vec3 tonedMirror = mix(coolBase, warmEdge, emberZone) * 0.45 + mirrorSky * 0.82;
    scatter = mix(scatter, tonedMirror, mirrorAmt);
  }

  // Shadow World 2.0: 3-Layer Eccentric Displaced Ghostly Planetary Umbra Shells in Space (W > 0, night limb)
  float ghostAlphaBoost = 0.0;
  if (shadowAmt > 0.005 && !hitsPlanet) {
    float nightLimbMask = smoothstep(0.20, -0.16, avgSunDot) * (1.0 - insideFactor);
    if (nightLimbMask > 0.01) {
      vec3 toCenter = uPlanetCenter - ro;
      float tClosest = max(dot(toCenter, rd), 0.0);
      vec3 closestPt = ro + rd * tClosest;
      vec3 radialVec = closestPt - uPlanetCenter;
      float radialDist = length(radialVec);
      float shellPos = (radialDist - Rplanet) / max(H_atmo, 1e-3);

      vec3 antiSun = -sunDir;
      vec3 perpA = normalize(cross(antiSun, abs(antiSun.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
      vec3 perpB = cross(antiSun, perpA);
      float limbAz = atan(dot(radialVec, perpB), dot(radialVec, perpA));

      // 3 eccentrically offset overlapping parallel-world umbra shells (crossing & breathing with azimuth)
      float ecc1 = 0.24 + 0.10 * sin(limbAz + 0.35);
      float ecc2 = 0.50 + 0.13 * cos(limbAz - 0.85);
      float ecc3 = 0.76 + 0.11 * sin(limbAz * 2.0 + 1.40);

      float s1 = exp(-pow((shellPos - ecc1) / 0.044, 2.0));
      float s2 = exp(-pow((shellPos - ecc2) / 0.048, 2.0));
      float s3 = exp(-pow((shellPos - ecc3) / 0.054, 2.0));

      // Classical astrolabe graduation interference ticks along middle brass-gold shell
      float astroTicks = 0.52 + 0.48 * smoothstep(0.35, 0.96, cos(limbAz * 32.0 + uTime * 0.35));
      vec3 ghostCol = vec3(0.28, 0.54, 0.96) * s1 * 0.82
                    + vec3(0.94, 0.72, 0.30) * s2 * 0.76 * astroTicks
                    + vec3(0.36, 0.76, 0.92) * s3 * 0.56;
      float ghostWeight = nightLimbMask * shadowAmt;
      scatter += ghostCol * ghostWeight * 0.94;
      ghostAlphaBoost = (s1 * 0.52 + s2 * 0.40 + s3 * 0.30) * ghostWeight;
    }
  }

  float peakScatter = max(scatter.r, max(scatter.g, scatter.b));
  float alpha = 1.0 - exp(-peakScatter * mix(1.55, 2.05, insideFactor));

  if (hitsPlanet) {
    float camInsideFade = smoothstep(0.0, H_atmo * 1.4, uCameraAlt);
    alpha *= mix(0.74, 0.42, camInsideFade);
  }

  // Brass optical lens depth/compositing separation: keep planet-disk haze from fogging lens interior
  if (hitsPlanet && uDimensionShift.x > 0.001 && length(uAugurLens.xyz) > 1e-5) {
    vec3 surfHitPos = ro + rd * planetHit.x;
    vec3 surfDir = normalize(surfHitPos - uPlanetCenter);
    vec3 lensCenter = normalize(uAugurLens.xyz);
    float lensRad = max(0.045, uAugurLens.w);
    float ang = acos(clamp(dot(surfDir, lensCenter), -1.0, 1.0));
    float lensClear = smoothstep(lensRad + 0.002, lensRad + 0.018, ang);
    alpha *= mix(1.0, lensClear, clamp(uDimensionShift.x, 0.0, 1.0));
  }

  float outerFeather = smoothstep(0.0, H_atmo * 0.42, segLen);
  alpha = clamp(max(alpha * outerFeather, ghostAlphaBoost * outerFeather), 0.0, 0.95);

  gl_FragColor = vec4(scatter, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const ATMO_FRONTSIDE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform float uAtmosphereRadius;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform float uCameraAlt;
uniform vec4 uTemporalPhaseW;
uniform vec4 uTemporalAnchor;
uniform vec4 uTemporalFx2;
uniform vec4 uTemporalCarrier;
uniform vec4 uDimensionShift;
uniform vec4 uAugurLens;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;

vec2 atmoFrontRaySphere(vec3 ro, vec3 rd, vec3 center, float radius) {
  vec3 oc = ro - center;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - radius * radius;
  float disc = b * b - c;
  if (disc < 0.0) return vec2(1e9, -1e9);
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

void main() {
  float H_atmo = max(uAtmosphereRadius - uPlanetRadius, uPlanetRadius * 0.02);
  float orbitalFade = smoothstep(H_atmo * 0.65, H_atmo * 2.6, uCameraAlt);
  if (orbitalFade <= 0.002) {
    discard;
  }

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 sunDir = normalize(uSunDir);

  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float rim = pow(1.0 - ndotv, 3.2) * smoothstep(0.0, 0.24, ndotv);

  float sunDot = dot(N, sunDir);
  float daySide = smoothstep(-0.20, 0.26, sunDot);
  float terminatorBand = exp(-pow((sunDot + 0.01) * 5.6, 2.0));

  float mirrorAmt = clamp(max(uDimensionShift.z, smoothstep(0.12, 0.95, max(-uTemporalPhaseW.x, 0.0))), 0.0, 1.0);
  float shadowAmt = clamp(max(uDimensionShift.y, smoothstep(0.08, 0.65, max(uTemporalPhaseW.x, 0.0))), 0.0, 1.0);

  vec3 rayleighBlue = mix(vec3(0.14, 0.52, 1.12), vec3(0.032, 0.105, 0.34), mirrorAmt);
  vec3 amberLimb = mix(vec3(1.24, 0.56, 0.18), vec3(1.02, 0.34, 0.08), mirrorAmt);
  float rimMix = clamp(terminatorBand * 0.85, 0.0, 1.0);
  float litWeight = mix(0.14 + 1.02 * daySide, 0.30 + 0.72 * daySide, mirrorAmt);
  vec3 col = mix(rayleighBlue, amberLimb, rimMix) * litWeight;

  float alpha = clamp(rim * mix(0.64, 0.66, mirrorAmt) * orbitalFade * mix(0.12 + 0.88 * daySide, 0.34 + 0.66 * daySide, mirrorAmt), 0.0, 0.54);

  if (shadowAmt > 0.005) {
    float nightEdge = smoothstep(0.12, -0.22, sunDot);
    float ghostRim = pow(1.0 - ndotv, 2.6) * smoothstep(0.02, 0.28, ndotv) * nightEdge * shadowAmt;
    vec3 ghostHalo = mix(vec3(0.24, 0.48, 0.88), vec3(0.90, 0.66, 0.28), terminatorBand * 0.8 + (1.0 - ndotv) * 0.35);
    col += ghostHalo * ghostRim * 0.66;
    alpha = clamp(alpha + ghostRim * 0.32 * orbitalFade, 0.0, 0.64);
  }

  // Brass optical lens depth/compositing separation: clear front-side haze over lens aperture
  if (uDimensionShift.x > 0.001 && length(uAugurLens.xyz) > 1e-5) {
    vec3 rd = normalize(vWorldPos - uCameraPos);
    vec2 pHit = atmoFrontRaySphere(uCameraPos, rd, uPlanetCenter, uPlanetRadius * 0.998);
    if (pHit.x < pHit.y && pHit.x > 0.0) {
      vec3 surfDir = normalize((uCameraPos + rd * pHit.x) - uPlanetCenter);
      vec3 lensCenter = normalize(uAugurLens.xyz);
      float lensRad = max(0.045, uAugurLens.w);
      float ang = acos(clamp(dot(surfDir, lensCenter), -1.0, 1.0));
      float lensClear = smoothstep(lensRad + 0.002, lensRad + 0.018, ang);
      alpha *= mix(1.0, lensClear, clamp(uDimensionShift.x, 0.0, 1.0));
    }
  }

  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function _syncLensUniformFromScene(mesh, scene) {
  if (!scene || !mesh?.material?.uniforms?.uAugurLens) return;
  let sMat = mesh.userData?._surfaceMatRef || null;
  if (!sMat || !sMat.uniforms?.uAugurLens) {
    sMat = null;
    scene.traverse((obj) => {
      if (!sMat && obj?.material?.uniforms?.uAugurLens && obj?.material?.uniforms?.uAlbedoMap) {
        sMat = obj.material;
      }
    });
    if (sMat) {
      mesh.userData._surfaceMatRef = sMat;
    }
  }
  if (sMat?.uniforms?.uAugurLens?.value) {
    mesh.material.uniforms.uAugurLens.value.copy(sMat.uniforms.uAugurLens.value);
  }
}

export function createAtmosphereShell({
  planetRadius = 10.0,
  atmosphereRadius = null,
  sunDir = null,
} = {}) {
  const r = Number.isFinite(Number(planetRadius)) && Number(planetRadius) > 0 ? Number(planetRadius) : 10.0;
  const atmoR =
    Number.isFinite(Number(atmosphereRadius)) && Number(atmosphereRadius) > r
      ? Number(atmosphereRadius)
      : r * 1.065;
  const resolvedSun = _resolveVec3(sunDir, 0.66, 0.48, 0.58).normalize();

  const sharedUniforms = {
    uPlanetCenter: { value: new THREE.Vector3(0, 0, 0) },
    uPlanetRadius: { value: r },
    uAtmosphereRadius: { value: atmoR },
    uSunDir: { value: resolvedSun },
    uCameraPos: { value: new THREE.Vector3(0, 0, r * 3.0) },
    uCameraAlt: { value: r * 2.0 },
    uTime: { value: 0.0 },
    ...createTemporalUniforms(),
  };

  const backGeo = new THREE.SphereGeometry(atmoR, 96, 64);
  const backMat = new THREE.ShaderMaterial({
    name: "PlanetaryAtmosphereBackSideMaterial",
    uniforms: sharedUniforms,
    vertexShader: ATMO_VERTEX_SHADER,
    fragmentShader: ATMO_BACKSIDE_FRAGMENT_SHADER,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    toneMapped: true,
  });

  const atmoMesh = new THREE.Mesh(backGeo, backMat);
  atmoMesh.name = "PlanetaryAtmosphereShell";
  atmoMesh.renderOrder = 20;
  atmoMesh.frustumCulled = false;

  const frontGeo = new THREE.SphereGeometry(atmoR * 0.996, 72, 48);
  const frontMat = new THREE.ShaderMaterial({
    name: "PlanetaryAtmosphereFrontSideMaterial",
    uniforms: sharedUniforms,
    vertexShader: ATMO_VERTEX_SHADER,
    fragmentShader: ATMO_FRONTSIDE_FRAGMENT_SHADER,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    toneMapped: true,
  });

  const frontMesh = new THREE.Mesh(frontGeo, frontMat);
  frontMesh.name = "PlanetaryAtmosphereLimbFront";
  frontMesh.renderOrder = 21;
  frontMesh.frustumCulled = false;
  atmoMesh.add(frontMesh);

  atmoMesh.onBeforeRender = (_renderer, scene) => {
    _syncLensUniformFromScene(atmoMesh, scene);
  };
  frontMesh.onBeforeRender = (_renderer, scene) => {
    _syncLensUniformFromScene(frontMesh, scene);
  };
  atmoMesh.userData.isPlanetaryAtmosphereShell = true;
  atmoMesh.userData.planetRadius = r;
  atmoMesh.userData.atmosphereRadius = atmoR;
  return atmoMesh;
}

// ---------------------------------------------------------------------------
// 3. Volumetric Cyclonic Cloud Deck with Drop-Shadow Hint & Altitude Fade
// ---------------------------------------------------------------------------
const CLOUD_VERTEX_SHADER = /* glsl */ `
uniform vec3 uPlanetCenter;

varying vec3 vWorldPos;
varying vec3 vSphereDir;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vec3 rel = worldPosition.xyz - uPlanetCenter;
  vSphereDir = normalize(rel);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const CLOUD_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform float uCloudRadius;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform float uCameraAlt;
uniform float uTime;
uniform float uCloudCoverage;
uniform float uCloudOpacity;
uniform float uShowClouds;

varying vec3 vWorldPos;
varying vec3 vSphereDir;

${GLSL_NOISE_LIB}
${GLSL_TEMPORAL_FIELD_LIB}

float cloudFbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 4; i++) {
    sum += amp * psNoise3D(p);
    p = PS_OCTAVE_MAT * p * 2.08 + vec3(9.2, 13.7, 5.1);
    amp *= 0.49;
  }
  return sum;
}

float sampleCloudDensity(vec3 dir, float t) {
  float lat = dir.y;
  float zonalShear = sin(lat * 4.71239) * 0.22;
  float driftAngle = t * (0.008 + 0.0055 * cos(lat * 3.14159)) + zonalShear;
  float cs = cos(driftAngle);
  float sn = sin(driftAngle);
  vec3 p = vec3(dir.x * cs - dir.z * sn, dir.y, dir.x * sn + dir.z * cs);

  vec3 warp = vec3(
    cloudFbm(p * 2.5 + vec3(1.4, 2.8, 0.7)),
    cloudFbm(p * 2.5 + vec3(6.1, 0.9, 4.3)),
    cloudFbm(p * 2.5 + vec3(3.2, 5.4, 8.1))
  ) - 0.5;

  vec3 windStretch = vec3(p.x * 1.10, p.y * 1.68, p.z * 1.10);
  vec3 warped = windStretch * 3.6 + warp * 1.48;

  float baseShape = cloudFbm(warped);
  float cumulusDetail = cloudFbm(warped * 3.2 - warp * 0.72 + vec3(t * 0.014, 0.0, -t * 0.011));
  float fineCirrus = psNoise3D(warped * 7.8 + warp * 1.25);

  float beltMod = 0.90 + 0.16 * cos(lat * 5.2) + 0.09 * sin(lat * 9.4);
  float raw = (baseShape * 0.54 + cumulusDetail * 0.34 + fineCirrus * 0.12) * beltMod;

  float threshold = 0.79 - clamp(uCloudCoverage, 0.15, 0.85) * 0.36;
  return smoothstep(threshold - 0.016, threshold + 0.078, raw);
}

void main() {
  float cloudAlt = max(uCloudRadius - uPlanetRadius, uPlanetRadius * 0.01);

  float altFade = smoothstep(2.6, 5.2, uCameraAlt);
  float viewDist = length(uCameraPos - vWorldPos);
  float nearFade = smoothstep(cloudAlt * 2.4, cloudAlt * 6.0, viewDist);
  float visibility = altFade * nearFade * uShowClouds;
  if (uDimensionShift.x > 0.001 && length(uAugurLens.xyz) > 1e-5) {
    vec3 rdCloud = normalize(vWorldPos - uCameraPos);
    vec2 pHit = psRaySphere(uCameraPos, rdCloud, uPlanetCenter, uPlanetRadius * 0.998);
    if (pHit.x < pHit.y && pHit.x > 0.0) {
      vec3 surfDir = normalize((uCameraPos + rdCloud * pHit.x) - uPlanetCenter);
      vec3 lensCenter = normalize(uAugurLens.xyz);
      float lensRad = max(0.045, uAugurLens.w);
      float ang = acos(clamp(dot(surfDir, lensCenter), -1.0, 1.0));
      float lensClear = smoothstep(lensRad + 0.006, lensRad + 0.024, ang);
      visibility *= mix(1.0, lensClear, clamp(uDimensionShift.x, 0.0, 1.0));
    }
  }
  if (visibility <= 0.003) {
    discard;
  }

  vec3 dir = normalize(vSphereDir);
  vec3 sunDir = normalize(uSunDir);
  vec3 V = normalize(uCameraPos - vWorldPos);

  TemporalFieldSample tfCloud = evalTemporalField(dir, uTime);
  float cTime = tfCloud.effectiveTime;
  float density = sampleCloudDensity(dir, cTime);

  vec3 sunTangent = sunDir - dir * dot(sunDir, dir);
  float sunTanLen = length(sunTangent);
  vec3 shadowStepDir = sunTanLen > 1e-4 ? (sunTangent / sunTanLen) : vec3(0.0, 1.0, 0.0);

  float sunElev = dot(dir, sunDir);
  float dayMask = smoothstep(-0.12, 0.16, sunElev);
  float shadowOffsetDensity = sampleCloudDensity(normalize(dir + shadowStepDir * 0.013), cTime);
  float dropShadowHint = clamp(shadowOffsetDensity - density * 0.85, 0.0, 1.0) * dayMask * 0.34;

  if (density <= 0.005 && dropShadowHint <= 0.004) {
    discard;
  }

  float sunSample = sampleCloudDensity(normalize(dir + shadowStepDir * 0.018), cTime);
  float selfShadow = clamp(1.0 - max(sunSample - density * 0.70, 0.0) * 2.05, 0.34, 1.0);

  float sunsetBand = exp(-pow((sunElev - 0.01) * 6.8, 2.0));

  float mirrorAmt = clamp(max(uDimensionShift.z, smoothstep(0.15, 0.95, max(-uTemporalPhaseW.x, 0.0))), 0.0, 1.0);

  vec3 litTopCol = mix(vec3(1.06, 1.04, 1.01), vec3(0.24, 0.17, 0.14), mirrorAmt);
  vec3 sunsetCol = mix(vec3(1.16, 0.60, 0.28), vec3(0.76, 0.26, 0.09), mirrorAmt);
  vec3 shadowBaseCol = mix(vec3(0.14, 0.22, 0.36), vec3(0.022, 0.032, 0.068), mirrorAmt);
  vec3 nightCol = mix(vec3(0.025, 0.035, 0.055), vec3(0.010, 0.016, 0.038), mirrorAmt);
  vec3 dropShadowCol = vec3(0.02, 0.035, 0.065);

  vec3 directTop = mix(litTopCol, sunsetCol, sunsetBand * 0.78);
  vec3 cloudLit = mix(shadowBaseCol, directTop, selfShadow * (0.24 + 0.76 * smoothstep(0.0, 0.62, density)));

  float cosTheta = dot(-V, sunDir);
  float silverLining = psMiePhase(cosTheta, 0.70) * (1.0 - density * 0.62) * 0.24 * dayMask;
  vec3 cloudColor = mix(nightCol, cloudLit, dayMask) + directTop * silverLining;

  float ndotv = abs(dot(dir, V));
  float limbSoft = smoothstep(0.02, 0.25, ndotv);

  float mirrorOpacityScale = mix(1.0, 0.56, mirrorAmt);
  float cloudAlpha = clamp(density * uCloudOpacity * mirrorOpacityScale * visibility * limbSoft, 0.0, 0.88);
  float shadowAlpha = clamp(dropShadowHint * uCloudOpacity * mirrorOpacityScale * visibility * limbSoft, 0.0, 0.30);

  float totalAlpha = clamp(cloudAlpha + shadowAlpha * (1.0 - cloudAlpha), 0.0, 0.90);
  vec3 finalCol = (cloudColor * cloudAlpha + dropShadowCol * shadowAlpha * (1.0 - cloudAlpha)) / max(totalAlpha, 1e-4);

  gl_FragColor = vec4(finalCol, totalAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createCloudShell({
  planetRadius = 10.0,
  cloudRadius = null,
  sunDir = null,
  cloudCoverage = 0.48,
  cloudOpacity = 0.82,
} = {}) {
  const r = Number.isFinite(Number(planetRadius)) && Number(planetRadius) > 0 ? Number(planetRadius) : 10.0;
  const cR =
    Number.isFinite(Number(cloudRadius)) && Number(cloudRadius) > r
      ? Number(cloudRadius)
      : r * 1.018;
  const resolvedSun = _resolveVec3(sunDir, 0.66, 0.48, 0.58).normalize();

  const geo = new THREE.SphereGeometry(cR, 96, 64);
  const mat = new THREE.ShaderMaterial({
    name: "PlanetaryCloudShellMaterial",
    uniforms: {
      uPlanetCenter: { value: new THREE.Vector3(0, 0, 0) },
      uPlanetRadius: { value: r },
      uCloudRadius: { value: cR },
      uSunDir: { value: resolvedSun },
      uCameraPos: { value: new THREE.Vector3(0, 0, r * 3.0) },
      uCameraAlt: { value: r * 2.0 },
      uTime: { value: 0.0 },
      uCloudCoverage: { value: Number.isFinite(Number(cloudCoverage)) ? Number(cloudCoverage) : 0.46 },
      uCloudOpacity: { value: Number.isFinite(Number(cloudOpacity)) ? Number(cloudOpacity) : 0.78 },
      uShowClouds: { value: 1.0 },
      ...createTemporalUniforms(),
    },
    vertexShader: CLOUD_VERTEX_SHADER,
    fragmentShader: CLOUD_FRAGMENT_SHADER,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    toneMapped: true,
  });

  const cloudMesh = new THREE.Mesh(geo, mat);
  cloudMesh.name = "PlanetaryCloudShell";
  cloudMesh.renderOrder = 15;
  cloudMesh.frustumCulled = false;

  cloudMesh.onBeforeRender = (_renderer, scene) => {
    _syncLensUniformFromScene(cloudMesh, scene);
  };
  cloudMesh.userData.isPlanetaryCloudShell = true;
  cloudMesh.userData.planetRadius = r;
  cloudMesh.userData.cloudRadius = cR;
  return cloudMesh;
}
