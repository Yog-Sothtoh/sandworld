/**
 * OpticalMemoryPass — Step 3D Cognitive & Post-Processing Pipeline
 *
 * Implements:
 *   1. Low-resolution (1/4-res) WebGLRenderTarget Optical Memory with active
 *      phase-misalignment convergence (0.8–1.5s) on rapid camera turns.
 *   2. Failure of Observation progressive transition (screen-center coordinate
 *      deviation + viewpoint detuning feedback).
 *   3. Focus Transfer depth-aware defocus layer (central / giant / void / nexus).
 *   4. Poincare Ball local negative-curvature conformal boundary & geodesic arcs.
 *
 * Zero hardcoded IP terms; WebGL2 safe; zero overhead when idle.
 */

export class OpticalMemoryPass {
  constructor(THREE, renderer, width = 800, height = 600) {
    this.THREE = THREE;
    this.renderer = renderer;
    this._ready = false;
    this._failed = false;

    this._fullW = Math.max(1, Math.floor(width));
    this._fullH = Math.max(1, Math.floor(height));
    this._lowW = Math.max(64, Math.floor(this._fullW * 0.25));
    this._lowH = Math.max(64, Math.floor(this._fullH * 0.25));

    // Optical Memory state machine
    this._energy = 0.0;
    this._convergeTimer = 0.0;
    this._convergeDuration = 1.15; // 0.8 - 1.5s active convergence window
    this._latchCooldown = 0.0;
    this._turnDir = new THREE.Vector2(1.0, 0.0);
    this._prevForward = new THREE.Vector3(0, 0, -1);
    this._currForward = new THREE.Vector3(0, 0, -1);
    this._prevCamPos = new THREE.Vector3();
    this._hasPrevCam = false;
    this._hasHistory = false;

    // Cognitive transition & focus state
    this.obsFailure = 0.0;
    this.focusLayer = 0; // 0: central, 1: stone_giant, 2: void, 3: light_nexus
    this.focusDepth = 32.0;
    this.focusStrength = 0.0;
    this.poincareWeight = 0.0;
    this.poleDragActive = 0.0;
    this.poleScreenPos = new THREE.Vector2(0.5, 0.5);

    this._initResources();
  }

  _initResources() {
    const THREE = this.THREE;
    if (!this.renderer) {
      this._failed = true;
      return;
    }
    try {
      const isWebGL2 = Boolean(this.renderer.capabilities?.isWebGL2);
      const lowType = isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
      const lowOpts = {
        type: lowType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
      };

      this._historyRT = new THREE.WebGLRenderTarget(this._lowW, this._lowH, lowOpts);
      this._currentLowRT = new THREE.WebGLRenderTarget(this._lowW, this._lowH, lowOpts);
      this._postInputRT = new THREE.WebGLRenderTarget(this._fullW, this._fullH, {
        type: THREE.UnsignedByteType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
      });

      const vert = `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `;

      // Downsample / copy pass for 1/4-res history capture
      this._copyMat = new THREE.ShaderMaterial({
        uniforms: {
          tDiffuse: { value: null },
        },
        vertexShader: vert,
        fragmentShader: `
          uniform sampler2D tDiffuse;
          varying vec2 vUv;
          void main() {
            gl_FragColor = texture2D(tDiffuse, vUv);
          }
        `,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });

      // Main Cognitive & Optical Memory Composite Shader
      this._compositeMat = new THREE.ShaderMaterial({
        uniforms: {
          tScene: { value: null },
          tHistory: { value: this._historyRT.texture },
          tDepth: { value: null },
          uHasDepth: { value: 0.0 },
          uCameraNear: { value: 0.5 },
          uCameraFar: { value: 4000.0 },
          uTexelSize: { value: new THREE.Vector2(1.0 / this._fullW, 1.0 / this._fullH) },
          uAspect: { value: this._fullW / Math.max(1, this._fullH) },
          uTime: { value: 0.0 },

          // 1. Optical Memory Active Convergence
          uMemoryEnergy: { value: 0.0 },
          uConvergeProgress: { value: 1.0 },
          uTurnDir: { value: new THREE.Vector2(1.0, 0.0) },

          // 2. Failure of Observation
          uObsFailure: { value: 0.0 },

          // 3. Focus Transfer (0..3)
          uFocusLayer: { value: 0.0 },
          uFocusDepth: { value: 32.0 },
          uFocusStrength: { value: 0.0 },

          // 4. Poincare Ball Negative-Curvature Projection Auxiliary Layer
          uPoincareWeight: { value: 0.0 },

          // 5. Pole Drag Highlight
          uPoleDragActive: { value: 0.0 },
          uPoleScreenPos: { value: new THREE.Vector2(0.5, 0.5) },
        },
        vertexShader: vert,
        fragmentShader: `
          uniform sampler2D tScene;
          uniform sampler2D tHistory;
          uniform sampler2D tDepth;
          uniform float uHasDepth;
          uniform float uCameraNear;
          uniform float uCameraFar;
          uniform vec2 uTexelSize;
          uniform float uAspect;
          uniform float uTime;

          uniform float uMemoryEnergy;
          uniform float uConvergeProgress;
          uniform vec2 uTurnDir;

          uniform float uObsFailure;
          uniform float uFocusLayer;
          uniform float uFocusDepth;
          uniform float uFocusStrength;
          uniform float uPoincareWeight;
          uniform float uPoleDragActive;
          uniform vec2 uPoleScreenPos;

          varying vec2 vUv;

          float linearizeDepth(float d) {
            float zNdc = d * 2.0 - 1.0;
            return (2.0 * uCameraNear * uCameraFar) / max(0.0001, (uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear)));
          }

          void main() {
            vec2 uv = vUv;
            vec2 centered = (uv - 0.5) * vec2(uAspect, 1.0);
            float rCenter = length(centered);

            // --- A. Failure of Observation: screen-center coordinate deviation + detuning ---
            float obs = clamp(uObsFailure, 0.0, 1.0);
            if (obs > 0.001) {
              float centerWell = exp(-rCenter * rCenter * 5.2);
              float shearAngle = atan(centered.y, centered.x) + obs * 1.45 + uTime * 0.55;
              vec2 detuneOffset = vec2(cos(shearAngle), sin(shearAngle)) * (0.015 * obs * centerWell);
              // Subtle hyperbolic radial pull at periphery
              vec2 radialPull = -centered * (0.012 * obs * smoothstep(0.18, 0.62, rCenter));
              uv = clamp(uv + detuneOffset + radialPull, vec2(0.002), vec2(0.998));
            }

            // --- B. Focus Transfer: depth-aware defocus outside active focusLayer ---
            vec3 sceneCol = texture2D(tScene, uv).rgb;
            if (uFocusStrength > 0.005 && uHasDepth > 0.5) {
              float rawD = texture2D(tDepth, uv).r;
              if (rawD < 0.99985) {
                float linZ = linearizeDepth(rawD);
                float relDiff = abs(linZ - uFocusDepth) / max(2.0, uFocusDepth * 0.62);
                float coc = smoothstep(0.16, 1.05, relDiff) * clamp(uFocusStrength, 0.0, 1.0);
                if (coc > 0.01) {
                  vec2 blurOff = uTexelSize * (1.2 + coc * 3.2);
                  vec3 blurCol = (
                    texture2D(tScene, clamp(uv + vec2( blurOff.x,  blurOff.y), vec2(0.001), vec2(0.999))).rgb +
                    texture2D(tScene, clamp(uv + vec2(-blurOff.x,  blurOff.y), vec2(0.001), vec2(0.999))).rgb +
                    texture2D(tScene, clamp(uv + vec2( blurOff.x, -blurOff.y), vec2(0.001), vec2(0.999))).rgb +
                    texture2D(tScene, clamp(uv + vec2(-blurOff.x, -blurOff.y), vec2(0.001), vec2(0.999))).rgb
                  ) * 0.25;
                  sceneCol = mix(sceneCol, blurCol, coc * 0.52);
                }
              }
            }

            // --- C. Optical Memory: 1/4-res old coordinate frame active convergence (deep blacks preserved) ---
            float mem = clamp(uMemoryEnergy, 0.0, 1.0);
            if (mem > 0.002) {
              float prog = clamp(uConvergeProgress, 0.0, 1.0);
              // Active damped spring convergence: starts phase-misaligned, actively pulls into lock
              float springDecay = exp(-3.4 * prog) * cos(prog * 3.8);
              float phaseAmp = 0.038 * abs(springDecay) * mem + 0.012 * (1.0 - prog) * mem;
              vec2 phaseVec = normalize(uTurnDir + vec2(1e-5, 0.0)) * phaseAmp;
              vec2 orthoVec = vec2(-phaseVec.y, phaseVec.x) * 0.40;

              vec2 uvCool = clamp(uv + phaseVec + orthoVec, vec2(0.002), vec2(0.998));
              vec2 uvWarm = clamp(uv - phaseVec * 0.65 - orthoVec, vec2(0.002), vec2(0.998));
              vec2 uvBase = clamp(uv + phaseVec * 0.16, vec2(0.002), vec2(0.998));

              vec3 histCool = texture2D(tHistory, uvCool).rgb;
              vec3 histWarm = texture2D(tHistory, uvWarm).rgb;
              vec3 histBase = texture2D(tHistory, uvBase).rgb;

              // Local gradient edge detection on the 1/4-res history frame so ONLY contours & highlights echo
              vec2 lowStep = uTexelSize * 4.5;
              float lB = dot(histBase, vec3(0.2126, 0.7152, 0.0722));
              float lX = dot(texture2D(tHistory, clamp(uvBase + vec2(lowStep.x, 0.0), vec2(0.002), vec2(0.998))).rgb, vec3(0.2126, 0.7152, 0.0722));
              float lY = dot(texture2D(tHistory, clamp(uvBase + vec2(0.0, lowStep.y), vec2(0.002), vec2(0.998))).rgb, vec3(0.2126, 0.7152, 0.0722));
              float histGrad = length(vec2(lX - lB, lY - lB));

              float lumaS = dot(sceneCol, vec3(0.2126, 0.7152, 0.0722));
              float deltaMask = smoothstep(0.07, 0.36, abs(lB - lumaS));
              float edgeMask = smoothstep(0.025, 0.16, histGrad) * smoothstep(0.10, 0.45, lB);
              float highlightMask = smoothstep(0.36, 0.82, lB) * deltaMask;
              float echoMask = clamp(edgeMask * 0.85 + highlightMask * 0.65, 0.0, 1.0);

              float fadeEnv = mem * (1.0 - smoothstep(0.76, 1.0, prog));
              // Dual-channel phase-misaligned silhouette echo (cool platinum-cyan & warm amber-gold)
              vec3 coolEcho = histCool * vec3(0.74, 0.92, 1.15);
              vec3 warmEcho = histWarm * vec3(1.12, 0.94, 0.72);
              vec3 phaseEcho = (coolEcho * 0.55 + warmEcho * 0.45) * echoMask * fadeEnv;

              // Preserve deep blacks & rich contrast; add only crisp phase-shifted edge/highlight echo
              sceneCol = sceneCol * (1.0 - 0.12 * echoMask * fadeEnv) + phaseEcho * 0.58;
            }

            // --- D. Failure of Observation: viewpoint detuning interference & reticle ---
            if (obs > 0.002) {
              float detuneRing = abs(rCenter - mix(0.26, 0.15, obs));
              float ringGlow = exp(-pow(detuneRing / 0.0022, 2.0)) * obs;
              float ang = atan(centered.y, centered.x);
              float ticks = pow(max(0.0, cos(ang * 8.0 + uTime * 0.35)), 18.0) * exp(-pow((rCenter - mix(0.22, 0.18, obs)) / 0.012, 2.0));
              sceneCol += vec3(0.88, 0.80, 0.62) * (ringGlow * 0.22 + ticks * obs * 0.28);

              // Subtle platinum-amber peripheral phase shear (no harsh green/magenta)
              float periph = smoothstep(0.30, 0.76, rCenter) * obs;
              vec3 shearA = texture2D(tScene, clamp(uv + centered * 0.0045 * periph, vec2(0.001), vec2(0.999))).rgb;
              vec3 shearB = texture2D(tScene, clamp(uv - centered * 0.0045 * periph, vec2(0.001), vec2(0.999))).rgb;
              vec3 phaseDetune = mix(shearA * vec3(1.04, 1.00, 0.94), shearB * vec3(0.94, 0.98, 1.06), 0.5);
              sceneCol = mix(sceneCol, phaseDetune, periph * 0.55);
            }

            // --- E. Poincare Ball Local Negative-Curvature Boundary & Geodesic Arcs ---
            float poinc = clamp(uPoincareWeight, 0.0, 1.0);
            if (poinc > 0.005) {
              float diskR = 0.455;
              float dBound = abs(rCenter - diskR);
              float boundLine = exp(-pow(dBound / 0.0028, 2.0)) * poinc;
              // Hyperbolic concentric foliation (Poincare metric ds = 2|dx|/(1-|x|^2))
              float normR = clamp(rCenter / diskR, 0.0, 0.995);
              float hypDist = log((1.0 + normR) / max(0.0001, 1.0 - normR));
              float hypRings = pow(0.5 + 0.5 * cos(hypDist * 4.5), 18.0) * smoothstep(0.18, 0.44, rCenter) * smoothstep(0.49, 0.45, rCenter);
              // Orthogonal hyperbolic geodesic arcs (8-fold)
              float angP = atan(centered.y, centered.x);
              float geoArcs = pow(max(0.0, cos(angP * 4.0 + normR * normR * 1.15)), 22.0) * smoothstep(0.20, 0.45, rCenter) * smoothstep(0.48, 0.44, rCenter);

              vec3 poincCol = vec3(0.58, 0.76, 0.96);
              sceneCol += poincCol * (boundLine * 0.32 + hypRings * poinc * 0.14 + geoArcs * poinc * 0.12);
              // Subtle negative-curvature exterior compression darkening beyond disk boundary
              float outsideMask = smoothstep(diskR, diskR + 0.12, rCenter) * poinc;
              sceneCol *= mix(1.0, 0.82, outsideMask);
            }

            // --- F. Inversion Pole P Drag Beacon ---
            if (uPoleDragActive > 0.01) {
              vec2 dPole = (uv - uPoleScreenPos) * vec2(uAspect, 1.0);
              float rPole = length(dPole);
              float poleRing = exp(-pow(abs(rPole - 0.036) / 0.003, 2.0));
              float poleCore = exp(-pow(rPole / 0.012, 2.0));
              sceneCol += vec3(1.0, 0.82, 0.45) * (poleRing * 0.45 + poleCore * 0.35) * uPoleDragActive;
            }

            gl_FragColor = vec4(clamp(sceneCol, 0.0, 1.0), 1.0);
          }
        `,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });

      this._quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this._quadScene = new THREE.Scene();
      this._quadMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this._compositeMat);
      this._quadMesh.frustumCulled = false;
      this._quadScene.add(this._quadMesh);

      this._ready = true;
    } catch (err) {
      console.warn("[OpticalMemoryPass] Initialization failed:", err);
      this._failed = true;
      this.dispose();
    }
  }

  resize(width, height) {
    if (!this._ready || this._failed) return;
    const dpr = Math.min(this.renderer?.getPixelRatio() || 1, 2);
    const fullW = Math.max(1, Math.floor(width * dpr));
    const fullH = Math.max(1, Math.floor(height * dpr));
    if (fullW === this._fullW && fullH === this._fullH) return;
    this._fullW = fullW;
    this._fullH = fullH;
    this._lowW = Math.max(64, Math.floor(fullW * 0.25));
    this._lowH = Math.max(64, Math.floor(fullH * 0.25));
    this._historyRT?.setSize(this._lowW, this._lowH);
    this._currentLowRT?.setSize(this._lowW, this._lowH);
    this._postInputRT?.setSize(fullW, fullH);
    this._compositeMat.uniforms.uTexelSize.value.set(1.0 / fullW, 1.0 / fullH);
    this._compositeMat.uniforms.uAspect.value = fullW / Math.max(1, fullH);
  }

  resetCameraTracking() {
    this._hasPrevCam = false;
    this._energy = 0.0;
    this._latchCooldown = 0.35;
  }

  triggerOpticalMemory(turnDx = 1.0, turnDy = 0.25, duration = 1.15) {
    this._energy = 1.0;
    this._convergeTimer = 0.0;
    this._convergeDuration = Math.max(0.8, Math.min(1.5, Number(duration) || 1.15));
    const len = Math.hypot(turnDx, turnDy);
    if (len > 1e-4) {
      this._turnDir.set(turnDx / len, turnDy / len);
    } else {
      this._turnDir.set(1.0, 0.2);
    }
    this._latchCooldown = 0.22;
  }

  step(dt, camera, state = {}) {
    if (!this._ready || this._failed) return;
    const safeDt = Math.max(0.001, Math.min(0.1, Number(dt) || 0.016));
    if (this._latchCooldown > 0) this._latchCooldown = Math.max(0, this._latchCooldown - safeDt);

    // Measure camera angular velocity to trigger Optical Memory on rapid turns
    if (camera && camera.getWorldDirection) {
      camera.getWorldDirection(this._currForward);
      if (this._hasPrevCam) {
        const dot = Math.max(-1, Math.min(1, this._prevForward.dot(this._currForward)));
        const angle = Math.acos(dot);
        const angVel = angle / safeDt;
        const posDelta = camera.position.distanceTo(this._prevCamPos);
        const isTeleport = angle > 0.95 || posDelta > 18.0;
        const isRapidTurn = !isTeleport && (angVel > 0.55 || (angVel > 0.28 && posDelta > 0.35));

        if (isRapidTurn && this._latchCooldown <= 0 && this._hasHistory) {
          // Project turn direction into screen space roughly via camera right/up
          const right = new this.THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
          const up = new this.THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
          const dFwd = this._currForward.clone().sub(this._prevForward);
          const dx = dFwd.dot(right);
          const dy = dFwd.dot(up);
          this._latchHistoryNextFrame = true;
          this.triggerOpticalMemory(dx, dy, 1.15);
        }
      }
      this._prevForward.copy(this._currForward);
      this._prevCamPos.copy(camera.position);
      this._hasPrevCam = true;
    }

    // Advance active convergence timer (0.8 - 1.5s)
    if (this._energy > 0.001) {
      this._convergeTimer += safeDt;
      const u = Math.min(1.0, this._convergeTimer / Math.max(0.8, this._convergeDuration));
      if (u >= 1.0) {
        this._energy = 0.0;
      } else {
        this._energy = Math.max(0.0, 1.0 - u * u * 0.85);
      }
    }

    if (state.obsFailure !== undefined) this.obsFailure = state.obsFailure;
    if (state.focusLayer !== undefined) this.focusLayer = state.focusLayer;
    if (state.focusDepth !== undefined) this.focusDepth = state.focusDepth;
    if (state.focusStrength !== undefined) this.focusStrength = state.focusStrength;
    if (state.poincareWeight !== undefined) this.poincareWeight = state.poincareWeight;
    if (state.poleDragActive !== undefined) this.poleDragActive = state.poleDragActive;
    if (state.poleScreenPos) this.poleScreenPos.copy(state.poleScreenPos);
  }

  isActive() {
    if (!this._ready || this._failed) return false;
    return (
      this._energy > 0.002 ||
      this.obsFailure > 0.002 ||
      this.focusStrength > 0.005 ||
      this.poincareWeight > 0.005 ||
      this.poleDragActive > 0.01
    );
  }

  getInputRenderTarget() {
    return this._postInputRT;
  }

  /**
   * Capture 1/4-res optical memory snapshot & composite onto screen (renderTarget = null).
   */
  renderComposite(renderer, sceneTexture, depthTexture, camera, elapsed) {
    if (!this._ready || this._failed || !renderer) return false;

    const prevTarget = renderer.getRenderTarget();

    // If a rapid turn just latched, freeze the previous 1/4-res frame into _historyRT
    if (this._latchHistoryNextFrame && this._hasHistory) {
      this._copyMat.uniforms.tDiffuse.value = this._currentLowRT.texture;
      this._quadMesh.material = this._copyMat;
      renderer.setRenderTarget(this._historyRT);
      renderer.render(this._quadScene, this._quadCam);
      this._latchHistoryNextFrame = false;
    }

    // Update 1/4-res current low-res buffer for future turn latching
    this._copyMat.uniforms.tDiffuse.value = sceneTexture;
    this._quadMesh.material = this._copyMat;
    renderer.setRenderTarget(this._currentLowRT);
    renderer.render(this._quadScene, this._quadCam);
    if (!this._hasHistory) {
      this._copyMat.uniforms.tDiffuse.value = this._currentLowRT.texture;
      renderer.setRenderTarget(this._historyRT);
      renderer.render(this._quadScene, this._quadCam);
      this._hasHistory = true;
    }

    // If completely idle, we don't need a fullscreen post-composite pass
    if (!this.isActive()) {
      renderer.setRenderTarget(prevTarget);
      return false;
    }

    const u = Math.min(1.0, this._convergeTimer / Math.max(0.8, this._convergeDuration));
    const uniforms = this._compositeMat.uniforms;
    uniforms.tScene.value = this._postInputRT.texture;
    uniforms.tHistory.value = this._historyRT.texture;
    uniforms.tDepth.value = depthTexture || null;
    uniforms.uHasDepth.value = depthTexture ? 1.0 : 0.0;
    uniforms.uCameraNear.value = camera ? camera.near : 0.5;
    uniforms.uCameraFar.value = camera ? camera.far : 4000.0;
    uniforms.uTime.value = elapsed || 0.0;

    uniforms.uMemoryEnergy.value = this._energy;
    uniforms.uConvergeProgress.value = u;
    uniforms.uTurnDir.value.copy(this._turnDir);

    uniforms.uObsFailure.value = this.obsFailure;
    uniforms.uFocusLayer.value = this.focusLayer;
    uniforms.uFocusDepth.value = this.focusDepth;
    uniforms.uFocusStrength.value = this.focusStrength;
    uniforms.uPoincareWeight.value = this.poincareWeight;
    uniforms.uPoleDragActive.value = this.poleDragActive;
    uniforms.uPoleScreenPos.value.copy(this.poleScreenPos);

    this._quadMesh.material = this._compositeMat;
    renderer.setRenderTarget(null);
    renderer.render(this._quadScene, this._quadCam);
    return true;
  }

  getState() {
    const u = Math.min(1.0, this._convergeTimer / Math.max(0.8, this._convergeDuration));
    return {
      ready: this._ready,
      memoryEnergy: Number(this._energy.toFixed(4)),
      convergeProgress: Number(u.toFixed(4)),
      convergeDuration: this._convergeDuration,
      obsFailure: Number(this.obsFailure.toFixed(4)),
      focusLayer: this.focusLayer,
      focusDepth: Number(this.focusDepth.toFixed(2)),
      focusStrength: Number(this.focusStrength.toFixed(4)),
      poincareWeight: Number(this.poincareWeight.toFixed(4)),
      poleDragActive: Number(this.poleDragActive.toFixed(4)),
    };
  }

  dispose() {
    this._historyRT?.dispose();
    this._currentLowRT?.dispose();
    this._postInputRT?.dispose();
    this._copyMat?.dispose();
    this._compositeMat?.dispose();
    this._quadMesh?.geometry?.dispose();
    this._historyRT = null;
    this._currentLowRT = null;
    this._postInputRT = null;
    this._copyMat = null;
    this._compositeMat = null;
    this._quadMesh = null;
    this._quadScene = null;
    this._quadCam = null;
    this._ready = false;
  }
}
