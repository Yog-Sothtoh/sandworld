/** Shared GLSL procedural noise, fBm, and triplanar math library. */

// ---------------------------------------------------------------------------
export const GLSL_NOISE_LIB = /* glsl */ `
float psHash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

// 3D value noise with exact analytic derivatives: returns vec4(value, dNdx, dNdy, dNdz)
vec4 psNoise3DGrad(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);

  // Quintic Hermite interpolation and its derivative
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

  float a = psHash13(i + vec3(0.0, 0.0, 0.0));
  float b = psHash13(i + vec3(1.0, 0.0, 0.0));
  float c = psHash13(i + vec3(0.0, 1.0, 0.0));
  float d = psHash13(i + vec3(1.0, 1.0, 0.0));
  float e = psHash13(i + vec3(0.0, 0.0, 1.0));
  float f1 = psHash13(i + vec3(1.0, 0.0, 1.0));
  float g = psHash13(i + vec3(0.0, 1.0, 1.0));
  float h = psHash13(i + vec3(1.0, 1.0, 1.0));

  float k0 = a;
  float k1 = b - a;
  float k2 = c - a;
  float k3 = e - a;
  float k4 = a - b - c + d;
  float k5 = a - c - e + g;
  float k6 = a - b - e + f1;
  float k7 = -a + b + c - d + e - f1 - g + h;

  float val = k0 + k1 * u.x + k2 * u.y + k3 * u.z +
              k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x +
              k7 * u.x * u.y * u.z;

  vec3 grad = du * vec3(
    k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
    k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
    k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y
  );

  return vec4(val, grad);
}

// Fast scalar 3D noise (no derivatives)
float psNoise3D(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  vec3 u = f * f * (3.0 - 2.0 * f);

  float a = psHash13(i + vec3(0.0, 0.0, 0.0));
  float b = psHash13(i + vec3(1.0, 0.0, 0.0));
  float c = psHash13(i + vec3(0.0, 1.0, 0.0));
  float d = psHash13(i + vec3(1.0, 1.0, 0.0));
  float e = psHash13(i + vec3(0.0, 0.0, 1.0));
  float f1 = psHash13(i + vec3(1.0, 0.0, 1.0));
  float g = psHash13(i + vec3(0.0, 1.0, 1.0));
  float h = psHash13(i + vec3(1.0, 1.0, 1.0));

  float x0 = mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  float x1 = mix(mix(e, f1, u.x), mix(g, h, u.x), u.y);
  return mix(x0, x1, u.z);
}

// Orthonormal rotation matrix to break octave axis alignment
const mat3 PS_OCTAVE_MAT = mat3(
   0.00,  0.80,  0.60,
  -0.80,  0.36, -0.48,
  -0.60, -0.48,  0.64
);

const mat3 PS_OCTAVE_MAT_T = mat3(
   0.00, -0.80, -0.60,
   0.80,  0.36, -0.48,
   0.60, -0.48,  0.64
);

// 4-octave 3D FBM returning vec4(value, grad.xyz) in world-space derivatives
vec4 psFbm3DGrad(vec3 p) {
  float value = 0.0;
  vec3 grad = vec3(0.0);
  float amp = 0.5;
  float freq = 1.0;
  mat3 m = mat3(1.0);

  for (int i = 0; i < 4; i++) {
    vec4 n = psNoise3DGrad(p);
    value += amp * n.x;
    grad += amp * freq * (m * n.yzw);
    p = PS_OCTAVE_MAT * p * 2.04 + vec3(13.7, 29.1, 7.3);
    m = m * PS_OCTAVE_MAT_T;
    freq *= 2.04;
    amp *= 0.5;
  }
  return vec4(value, grad);
}

// 3-octave ridged FBM with analytic derivatives for crisp fractured cliff relief
vec4 psRidgedFbm3DGrad(vec3 p) {
  float value = 0.0;
  vec3 grad = vec3(0.0);
  float amp = 0.55;
  float freq = 1.0;
  float weight = 1.0;
  mat3 m = mat3(1.0);

  for (int i = 0; i < 3; i++) {
    vec4 n = psNoise3DGrad(p);
    float centered = n.x * 2.0 - 1.0;
    float s = sign(centered);
    float ridge = 1.0 - abs(centered);
    float ridgeSq = ridge * ridge;
    vec3 ridgeGrad = -4.0 * ridge * s * n.yzw;

    value += amp * ridgeSq * weight;
    grad += amp * freq * weight * (m * ridgeGrad);
    weight = clamp(ridgeSq * 1.45, 0.2, 1.0);

    p = PS_OCTAVE_MAT * p * 2.13 + vec3(5.2, 17.4, 23.9);
    m = m * PS_OCTAVE_MAT_T;
    freq *= 2.13;
    amp *= 0.48;
  }
  return vec4(value, grad);
}

// Fast scalar 3-octave ridged FBM (for directional sun-side ridge self-shadowing)
float psRidgedFbm3D(vec3 p) {
  float value = 0.0;
  float amp = 0.55;
  float weight = 1.0;
  for (int i = 0; i < 3; i++) {
    float n = psNoise3D(p) * 2.0 - 1.0;
    float ridge = 1.0 - abs(n);
    float ridgeSq = ridge * ridge;
    value += amp * ridgeSq * weight;
    weight = clamp(ridgeSq * 1.45, 0.2, 1.0);
    p = PS_OCTAVE_MAT * p * 2.13 + vec3(5.2, 17.4, 23.9);
    amp *= 0.48;
  }
  return value;
}

// 2D value noise with analytic derivatives for triplanar detail planes
vec3 psNoise2DGrad(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

  float a = psHash13(vec3(i + vec2(0.0, 0.0), 1.7));
  float b = psHash13(vec3(i + vec2(1.0, 0.0), 1.7));
  float c = psHash13(vec3(i + vec2(0.0, 1.0), 1.7));
  float d = psHash13(vec3(i + vec2(1.0, 1.0), 1.7));

  float k0 = a;
  float k1 = b - a;
  float k2 = c - a;
  float k3 = a - b - c + d;

  float val = k0 + k1 * u.x + k2 * u.y + k3 * u.x * u.y;
  vec2 grad = du * vec2(k1 + k3 * u.y, k2 + k3 * u.x);
  return vec3(val, grad);
}

// Ray-sphere intersection: returns vec2(tNear, tFar); tNear > tFar means miss
vec2 psRaySphere(vec3 ro, vec3 rd, vec3 center, float radius) {
  vec3 oc = ro - center;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - radius * radius;
  float disc = b * b - c;
  if (disc < 0.0) {
    return vec2(1e20, -1e20);
  }
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

// Rayleigh & Henyey-Greenstein Mie phase functions
float psRayleighPhase(float cosTheta) {
  return 0.05968310365 * (1.0 + cosTheta * cosTheta);
}

float psMiePhase(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return 0.07957747154 * ((1.0 - g2) / pow(denom, 1.5));
}

// Lightweight projected cloud-deck shadow density aligned with the volumetric cloud layer
float psSampleCloudShadow(vec3 dir, float t, float coverage) {
  float lat = dir.y;
  float zonalShear = sin(lat * 4.71239) * 0.22;
  float driftAngle = t * (0.008 + 0.0055 * cos(lat * 3.14159)) + zonalShear;
  float cs = cos(driftAngle);
  float sn = sin(driftAngle);
  vec3 p = vec3(dir.x * cs - dir.z * sn, dir.y, dir.x * sn + dir.z * cs);

  // Single-octave synoptic swirl warp (matches cloudFbm fundamental frequency at 1/5th cost)
  vec3 warp = vec3(
    psNoise3D(p * 2.5 + vec3(1.4, 2.8, 0.7)),
    psNoise3D(p * 2.5 + vec3(6.1, 0.9, 4.3)),
    psNoise3D(p * 2.5 + vec3(3.2, 5.4, 8.1))
  ) - 0.5;

  vec3 windStretch = vec3(p.x * 1.15, p.y * 1.55, p.z * 1.15);
  vec3 warped = windStretch * 3.1 + warp * 1.05;

  // Soft 2-octave shadow density (naturally blurs penumbra like real atmospheric cloud shadows)
  float n0 = psNoise3D(warped);
  float n1 = psNoise3D(PS_OCTAVE_MAT * warped * 2.08 + vec3(9.2, 13.7, 5.1));
  float beltMod = 0.94 + 0.12 * cos(lat * 5.2) + 0.07 * sin(lat * 9.4);
  float raw = (n0 * 0.67 + n1 * 0.33) * beltMod;

  float threshold = 0.72 - clamp(coverage, 0.15, 0.85) * 0.44;
  return smoothstep(threshold - 0.095, threshold + 0.155, raw);
}
`;

// ---------------------------------------------------------------------------
// 1. Planetary Surface Material (4K Multi-Region Tile Relay + Cinema PBR)
// ---------------------------------------------------------------------------
