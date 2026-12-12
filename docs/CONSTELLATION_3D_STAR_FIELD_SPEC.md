# 3D Star-Orb Apertures & 13 Constellations Visual & Geometric Specification

> **Document Scope**: Authoritative Elder Scrolls cosmology & astronomy visual/geometric specification for the 3D celestial star-field, solar aperture, 12 fixed constellations (3 Guardians + 9 Charges), and 13th wandering Unstar constellation.
>
> **Architecture & Purity Rule**: All lore terms in this specification live strictly in `docs/` (project documentation). Engine code in `world_sandbox/` **MUST** use only the generic, zero-IP identifiers defined in **Section 5** so `tests/test_purity_gate.py` passes with zero violations.
>
> **Evidence Tags** (consistent with `TES_True_Cosmology_Geometry_Spec.md`):
> - **`[L]` Lore Evidence**: Directly attested in in-game texts (*The Firmament*, *36 Lessons of Vivec: Sermon 33*, *Exegesis of Merid-Nunda*, ESO Craglorn/Khajiiti texts) or developer cosmology (*General:Cosmology*, Temple Zero / Michael Kirkbride, 1999) and official game visuals (*TES V: Skyrim*, *ESO*, *The Elder Scrolls: Legends*).
> - **`[I]` Interpretation**: Geometric/physical reconciliation of `[L]` sources (e.g., higher-dimensional aperture projection as 3D luminous orbs).
> - **`[M]` Mathematical Model**: Normalized 3D coordinates, spherical-band radial distributions, graph topologies, and slither kinematics.
> - **`[V]` Visualization**: WebGL2 / Three.js shader, material, palette, and rendering parameters.

---

## 1. Lore-Verified Properties of 3D Star-Orb Apertures & Magnus

### 1.1 Why Stars Are 3D Luminous Spherical Apertures (Not Flat 2D Dots)

1. **Cosmological Origin `[L]`**:
   - In *General:Cosmology* (Imperial Library / UESP `Lore:Astronomy`, `Lore:Stars`), stars are **"bridges to Aetherius, the magic plane"** left behind when **Magnus** (the divine architect of Mundus) and his followers, the **Magna Ge** ("Children of Magnus" / *Star-Orphans*, including **Mnemoli** the Blue Star and **Merid-Nunda**), fled Mundus during the Dawn Era and punched through the boundary of Oblivion back into Aetherius.
   - Apparent size in the baseline cosmological model reflects **tear/aperture diameter** rather than flat Euclidean proximity (*"Larger stars, therefore, are not closer to the mortal plane, they are just larger tears in Oblivion"*).
   - Starlight is raw Aetherial magicka (*varliance*): *"Av molag anyammis, av latta magicka"* (*From fire, life; from light, magic*).

2. **3D Spherical Orb Substance & Multi-Depth Evidence `[L][I]`**:
   - **Higher-Dimensional Puncture Geometry `[I]`**: A puncture through a 4D/higher-dimensional spatial boundary separating Oblivion from infinite Aetherius does not appear to a 3D observer as a flat 2D circular cutout on a painted dome; it manifests in 3D space as an **omnidirectional 3D spherical aperture ("white hole" / radiant orb)** pouring Aetherial light outward in all directions.
   - **TES V: Skyrim — 3D Skill Sky & Apocrypha `[L]`**: Both the Skyrim skill-tree celestial vault and the constellation representations in Apocrypha explicitly render stars as **3D luminous orbs dispersed across three-dimensional depth**, exhibiting genuine camera parallax, volumetric halos, and glowing filaments suspended within colored cosmic nebulae (Warrior = crimson/amber-red, Mage = cobalt/cyan-blue, Thief = emerald/viridian-green).
   - **The Elder Scrolls Online (ESO) — Substance & Craglorn Celestials `[L]`**:
     - The *Orb of Magnus* memento depicts Magnus as a solid, radiant 3D golden-white orb.
     - Pre-Riddle'Thar Khajiiti lore describes Magnus as *"a stone to reflect the Varliance Gate"* and *"the Aether Prism, which opens at Dawn and closes at Dusk"*; Templar *Nova* abilities call down *"a fragment of the sun"*.
     - In Craglorn, the **Celestials** (Warrior, Mage, Thief, Serpent) manifest as living Aetherial avatars channeled through Apex Stones and Mundus Stones; the ESO **Champion System** depicts the 3 Guardian clusters and their 9 Charges as navigable 3D volumetric star-fields with glowing spherical star nodes and constellation web lines.
   - **The Elder Scrolls: Legends — CG & Ranked Ladder Aesthetics `[L]`**:
     - The ranked ladder maps the 12 fixed constellations plus the Serpent into crisp, high-contrast celestial star-graphs floating in deep astral space: jewel-like white-gold/ice-blue star orbs with subtle 4-point optical flare spikes, razor-thin luminous connecting filaments, and faint mythic figure silhouettes behind the node graph.

3. **Reconciling "Equidistant Shell" with "3D Parallax Depth" `[M][V]`**:
   - **Mortal-Sky Baseline**: All fixed stars occupy an enclosing celestial shell of mean radius $R_{\text{shell}}$ around the mortal plane.
   - **3D Volumetric Shell Band**: To preserve both lore-accurate enclosure and Skyrim/ESO 3D parallax, each star node $i$ is placed at spherical coordinates $(\lambda_i, \varphi_i, r_i)$ where:
     $$r_i = R_{\text{shell}} \cdot (1 + \delta_i), \qquad \delta_i \in [-0.08,\, +0.08]$$
   - Each star is rendered as a **true 3D volumetric orb** (instanced low-poly icosphere or raymarched sphere billboard with view-normal Fresnel falloff, white-hot Aetherial core, chromatic outer corona, and subtle diffraction flare) — never a flat `gl_PointCoord` square or 2D painted dot.

### 1.2 Magnus — The Primary Solar Aperture `[L][V]`

- **Lore Identity**: The largest tear in the Oblivion boundary, punched by Magnus when he withdrew from creation. Its radiance supplies the primary flow of magicka to Mundus; the daytime sky is *"the multicolored elemental cloak of Magnus the sun"* (*Cosmology*).
- **3D Rendering Spec `[V]`**:
  - **Geometry**: Multi-layered 3D spherical aperture orb (`solar_aperture_primary`) at shell radius $R_{\text{shell}}$, angular radius $6\times\text{–}10\times$ the brightest standard star orb.
  - **Layered Shader**:
    1. **Inner Core**: Saturated blinding white-gold (`#FFFDF2`), high HDR emissive (> 3.0) for bloom pickup.
    2. **Aether Prism Rim**: Thin chromatic iridescence ring (gold $\to$ pale cyan $\to$ violet) referencing the Khajiiti *Aether Prism*.
    3. **Volumetric Corona & Rays**: Soft radial falloff + slowly rotating procedural Aetherial filaments; zero hard-edged flat disc cutoff.

---

## 2. Canonical Structure of the 13 Constellations

Per *The Firmament* and *General:Cosmology* `[L]`:
- **12 Fixed Constellations** govern the 12 months ("Seasons") of the calendar, organized into **3 Guardian Triads** (each Guardian protects **3 Charges** from the Serpent).
- **Dominion Planets `[L]`**: Each of the 3 Guardian constellations uniquely includes one of the Eight Aedric planets as its **Eye**:
  - **The Warrior** $\leftarrow$ **Akatosh** (*Eye of the Warrior*)
  - **The Mage** $\leftarrow$ **Julianos** (*Eye of the Sage / Mage*)
  - **The Thief** $\leftarrow$ **Arkay** (*Eye of the Thief*)
- **9 Charges**: Composed purely of fixed stars (Aetherial apertures).
- **13th Constellation — The Serpent** (*The Snake* / *Scaled Blanket*): Has **no season**, belongs to no Guardian, is composed of **13 Unstars** (*36 Lessons of Vivec, Sermon 33*: *"the Scaled Blanket, made of not-stars, whose number is thirteen"*), and **wanders/slithers** across the celestial sphere threatening the other constellations.

### 2.1 Celestial Triad & Calendar Overview

| # | Lore Name | Role | Guardian Group | Calendar Month (Season) | Dominion Planet / Special Node | Skyrim / ESO Nebula Hue |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| 01 | **The Warrior** | Guardian | Triad A (Combat) | Last Seed (Month 8) | **Akatosh** (Eye of the Warrior) | Crimson / Amber-Red (`#D94A2B`) |
| 02 | **The Lady** | Charge | Triad A (Warrior) | Heartfire (Month 9) | — (Pure Stars) | Warm Rose-Gold (`#E07B63`) |
| 03 | **The Steed** | Charge | Triad A (Warrior) | Midyear (Month 6) | — (Pure Stars) | Fiery Ochre-Red (`#D46534`) |
| 04 | **The Lord** | Charge | Triad A (Warrior) | First Seed (Month 3) | — (Pure Stars) | Deep Ruby-Bronze (`#B83B28`) |
| 05 | **The Mage** | Guardian | Triad B (Magic) | Rain's Hand (Month 4) | **Julianos** (Eye of the Sage) + 3-star Staff Orb | Cobalt / Cyan-Blue (`#3388E6`) |
| 06 | **The Apprentice** | Charge | Triad B (Mage) | Sun's Height (Month 7) | — (Pure Stars) | Cerulean / Ice-Blue (`#5AA8F5`) |
| 07 | **The Atronach** *(Golem)* | Charge | Triad B (Mage) | Sun's Dusk (Month 11) | — (Pure Stars) | Arcane Indigo-Cyan (`#4E6CE6`) |
| 08 | **The Ritual** | Charge | Triad B (Mage) | Morning Star (Month 1) | — (Pure Stars) | Pale Astral Blue (`#7AB8F0`) |
| 09 | **The Thief** | Guardian | Triad C (Stealth) | Evening Star (Month 12) | **Arkay** (Eye of the Thief) | Emerald / Viridian (`#2EB872`) |
| 10 | **The Lover** | Charge | Triad C (Thief) | Sun's Dawn (Month 2) | — (Pure Stars) | Jade / Mint-Gold (`#5CD693`) |
| 11 | **The Shadow** | Charge | Triad C (Thief) | Second Seed (Month 5) | — (Pure Stars) | Deep Pine-Teal (`#1F7A5C`) |
| 12 | **The Tower** | Charge | Triad C (Thief) | Frostfall (Month 10) | — (Pure Stars) | Sea-Green / Silver (`#46A88A`) |
| 13 | **The Serpent** *(Snake)* | Wandering 13th | Independent | None (Wanders / Threatens all) | **13 Unstars** (Void-core anti-stars) | Venomous Violet-Void (`#5C1F78` + `#050308` core) |

---

## 3. Exact Star-Node Counts, Silhouettes & 3D Edge Topologies

> **Coordinate Convention `[M]`**:
> Each constellation is defined in a normalized local tangent frame `(u, v, dz)` where `u ∈ [-1, 1]` (local east/right), `v ∈ [-1, 1]` (local north/up), and `dz ∈ [-0.08, +0.08]` (radial depth offset relative to $R_{\text{shell}}$, where `+` is slightly closer to the observer for 3D parallax).
> Node indices are `0`-based. Nodes marked **`[D]`** are Dominion Planet nodes (larger golden/tinted planetary orb); nodes marked **`[U]`** are Unstar anti-apertures.
>
> **Lore vs. Engineering Normalization Note**: Canonical text explicitly fixes **13 Unstars** for the Serpent (`[L]` Sermon 33), **1 Dominion Planet** per Guardian (`[L]` *Cosmology*), and the **3-star staff-orb triad** for the Mage (`[L]` Skyrim skybox). Across *Morrowind*, *Oblivion*, *Skyrim*, *ESO*, and *TES: Legends*, decorative star counts on 2D icons vary; the topologies below encode the canonical recognizable silhouettes from *The Firmament* / Standing Stones / ESO Champion UI into deterministic, clean 3D node-edge graphs (`[M][V]`).

---

### Triad A — Guardian 1 & Charges (Crimson / Amber-Gold Nebula)

#### 01. The Warrior (`constellation_01`, Guardian)
- **Node Count**: **11 nodes** (10 star orbs + 1 Dominion Planet `n0` = Eye of the Warrior)
- **Iconic Silhouette**: Broad-shouldered armored fighter in heroic stance—helmed head (`n0`), wide torso (`n1–n3`), raised sword/blade arm sweeping up-right (`n4–n6`), shield/guard arm held left (`n7–n8`), planted warrior stride (`n9–n10`).
- **Nodes `(u, v, dz)`**:
  - `0 [D]`: `(0.00, 0.72, +0.05)` — Head / Eye of the Warrior (Dominion Planet)
  - `1`: `(-0.28, 0.42, +0.01)` — Left shoulder
  - `2`: `(0.26, 0.44, +0.02)` — Right shoulder
  - `3`: `(0.00, 0.02, -0.02)` — Belt / waist core
  - `4`: `(0.52, 0.56, +0.04)` — Right elbow / hilt
  - `5`: `(0.74, 0.84, +0.06)` — Raised blade tip
  - `6`: `(0.62, 0.34, +0.01)` — Sword pommel / crossguard
  - `7`: `(-0.56, 0.24, +0.03)` — Shield upper rim
  - `8`: `(-0.48, -0.14, +0.02)` — Shield lower rim
  - `9`: `(-0.26, -0.68, -0.04)` — Left foot
  - `10`: `(0.30, -0.66, -0.03)` — Right foot
- **Edges**: `[[0,1], [0,2], [1,2], [1,3], [2,3], [2,4], [4,5], [4,6], [1,7], [7,8], [8,3], [3,9], [3,10]]`

#### 02. The Lady (`constellation_02`, Charge of Warrior)
- **Node Count**: **9 nodes**
- **Iconic Silhouette**: Graceful standing figure with raised/welcoming arms and flowing hourglass gown.
- **Nodes `(u, v, dz)`**:
  - `0`: `(0.00, 0.80, +0.04)` — Crown / head
  - `1`: `(-0.22, 0.46, +0.01)` — Left shoulder
  - `2`: `(0.22, 0.46, +0.02)` — Right shoulder
  - `3`: `(-0.56, 0.62, +0.05)` — Raised left hand
  - `4`: `(0.56, 0.62, +0.05)` — Raised right hand
  - `5`: `(0.00, 0.14, -0.01)` — Waist
  - `6`: `(-0.34, -0.58, -0.04)` — Gown left hem
  - `7`: `(0.34, -0.58, -0.03)` — Gown right hem
  - `8`: `(0.00, -0.74, -0.02)` — Gown center hem
- **Edges**: `[[0,1], [0,2], [1,3], [2,4], [1,5], [2,5], [5,6], [5,7], [6,8], [7,8]]`

#### 03. The Steed (`constellation_03`, Charge of Warrior)
- **Node Count**: **10 nodes**
- **Iconic Silhouette**: Rearing/galloping horse in profile facing right—arched neck and head (`n0–n2`), muscular chest/back (`n3–n5`), raised forelegs (`n6–n7`), driving hind leg (`n8`), and streaming tail (`n9`).
- **Nodes `(u, v, dz)`**:
  - `0`: `(0.72, 0.62, +0.05)` — Muzzle / head
  - `1`: `(0.50, 0.78, +0.04)` — Crest / mane peak
  - `2`: `(0.32, 0.42, +0.02)` — Neck base / withers
  - `3`: `(0.34, 0.08, +0.01)` — Chest
  - `4`: `(-0.18, 0.22, -0.02)` — Saddle / back
  - `5`: `(-0.52, 0.08, -0.03)` — Haunch / croup
  - `6`: `(0.68, -0.06, +0.04)` — Foreleg knee (raised)
  - `7`: `(0.48, -0.44, +0.02)` — Forehoof
  - `8`: `(-0.62, -0.62, -0.05)` — Hind hoof
  - `9`: `(-0.84, 0.28, -0.04)` — Flowing tail tip
- **Edges**: `[[0,1], [1,2], [2,3], [2,4], [3,4], [4,5], [3,6], [6,7], [5,8], [5,9]]`

#### 04. The Lord (`constellation_04`, Charge of Warrior)
- **Node Count**: **10 nodes**
- **Iconic Silhouette**: Regal, broad-shouldered sovereign with crowned helm (`n0–n1`), wide pauldrons (`n2–n3`), central breastplate/heart (`n4`), vertical great-sword/scepter held front-right (`n5–n7`), and wide grounded cloak/stance (`n8–n9`).
- **Nodes `(u, v, dz)`**:
  - `0`: `(0.00, 0.84, +0.05)` — Crown apex
  - `1`: `(0.00, 0.58, +0.03)` — Helm / brow
  - `2`: `(-0.42, 0.46, +0.02)` — Left pauldron
  - `3`: `(0.42, 0.46, +0.02)` — Right pauldron
  - `4`: `(0.00, 0.12, 0.00)` — Chest / mantle clasp
  - `5`: `(0.56, 0.14, +0.04)` — Scepter / sword grip
  - `6`: `(0.60, 0.68, +0.06)` — Scepter / blade crown
  - `7`: `(0.54, -0.46, +0.01)` — Scepter / blade base
  - `8`: `(-0.36, -0.68, -0.04)` — Left cloak base
  - `9`: `(0.24, -0.70, -0.03)` — Right cloak base
- **Edges**: `[[0,1], [1,2], [1,3], [2,4], [3,4], [3,5], [5,6], [5,7], [2,8], [4,8], [4,9], [8,9]]`

---

### Triad B — Guardian 2 & Charges (Cobalt / Cyan-Blue Nebula)

#### 05. The Mage (`constellation_05`, Guardian)
- **Node Count**: **12 nodes** (11 star orbs + 1 Dominion Planet `n0` = Eye of the Sage, including the canonical **3-star staff-orb cluster** `n5–n7` attested in Skyrim's skybox)
- **Iconic Silhouette**: Hooded robed mage holding a tall staff on the left (`n5–n8`) topped by a glowing triangle of 3 stars, with casting hand extended right (`n9–n10`) and sweeping robe hem (`n11`).
- **Nodes `(u, v, dz)`**:
  - `0 [D]`: `(0.04, 0.72, +0.05)` — Hood / Eye of the Sage (Dominion Planet)
  - `1`: `(-0.20, 0.42, +0.01)` — Left shoulder
  - `2`: `(0.26, 0.42, +0.02)` — Right shoulder
  - `3`: `(0.02, -0.04, -0.02)` — Robe waist
  - `4`: `(-0.46, 0.24, +0.02)` — Staff grip
  - `5`: `(-0.56, 0.80, +0.06)` — Staff orb apex (3-star triad #1)
  - `6`: `(-0.72, 0.62, +0.05)` — Staff orb left (3-star triad #2)
  - `7`: `(-0.44, 0.60, +0.05)` — Staff orb right (3-star triad #3)
  - `8`: `(-0.42, -0.70, -0.04)` — Staff base
  - `9`: `(0.58, 0.48, +0.04)` — Extended casting hand
  - `10`: `(0.76, 0.64, +0.06)` — Arcane spark tip
  - `11`: `(0.28, -0.72, -0.04)` — Robe right hem
- **Edges**: `[[0,1], [0,2], [1,3], [2,3], [1,4], [4,7], [5,6], [6,7], [7,5], [4,8], [2,9], [9,10], [3,8], [3,11], [8,11]]`

#### 06. The Apprentice (`constellation_06`, Charge of Mage)
- **Node Count**: **8 nodes**
- **Iconic Silhouette**: Leaning/kneeling novice mage channeling an ascending arc of magicka between outstretched hands (`n3–n5`).
- **Nodes `(u, v, dz)`**:
  - `0`: `(-0.14, 0.68, +0.04)` — Head
  - `1`: `(-0.24, 0.34, +0.01)` — Shoulders
  - `2`: `(-0.10, -0.08, -0.01)` — Torso / knee bend
  - `3`: `(0.26, 0.38, +0.04)` — Raised hand
  - `4`: `(0.58, 0.66, +0.06)` — Channeled spell apex
  - `5`: `(0.48, 0.14, +0.03)` — Lower channeling hand
  - `6`: `(-0.46, -0.58, -0.04)` — Trailing foot
  - `7`: `(0.22, -0.62, -0.03)` — Forward knee / foot
- **Edges**: `[[0,1], [1,2], [1,3], [3,4], [4,5], [2,5], [2,6], [2,7]]`

#### 07. The Atronach / The Golem (`constellation_07`, Charge of Mage)
- **Node Count**: **10 nodes**
- **Iconic Silhouette**: Heavy, angular elemental construct with faceted head/flame crest (`n0`), massive blocky shoulders (`n1–n2`), twin raised fists (`n3–n4`), core/sigil chest (`n5`), narrow waist (`n6`), and wide pillar legs (`n7–n9`).
- **Nodes `(u, v, dz)`**:
  - `0`: `(0.00, 0.78, +0.05)` — Elemental crest / head
  - `1`: `(-0.46, 0.52, +0.03)` — Heavy left shoulder
  - `2`: `(0.46, 0.52, +0.03)` — Heavy right shoulder
  - `3`: `(-0.70, 0.14, +0.04)` — Left fist
  - `4`: `(0.70, 0.14, +0.04)` — Right fist
  - `5`: `(0.00, 0.26, +0.02)` — Core heart / sigil
  - `6`: `(0.00, -0.14, -0.01)` — Waist keystone
  - `7`: `(-0.34, -0.68, -0.04)` — Left pillar foot
  - `8`: `(0.34, -0.68, -0.04)` — Right pillar foot
  - `9`: `(0.00, -0.46, -0.02)` — Pelvis bridge
- **Edges**: `[[0,1], [0,2], [1,2], [1,3], [2,4], [1,5], [2,5], [5,6], [6,9], [9,7], [9,8]]`

#### 08. The Ritual (`constellation_08`, Charge of Mage)
- **Node Count**: **9 nodes**
- **Iconic Silhouette**: Ceremonial celebrant/vessel centered beneath an overhead lunar/astral crescent arc (`n0–n2`), with raised invocation arms (`n4–n5`) and altar/base triangle (`n6–n8`).
- **Nodes `(u, v, dz)`**:
  - `0`: `(-0.54, 0.70, +0.04)` — Crescent arc left horn
  - `1`: `(0.00, 0.86, +0.06)` — Crescent arc zenith
  - `2`: `(0.54, 0.70, +0.04)` — Crescent arc right horn
  - `3`: `(0.00, 0.36, +0.02)` — Celebrant head / chalice rim
  - `4`: `(-0.44, 0.28, +0.03)` — Left invocation hand
  - `5`: `(0.44, 0.28, +0.03)` — Right invocation hand
  - `6`: `(0.00, -0.08, -0.01)` — Altar / vessel stem
  - `7`: `(-0.38, -0.64, -0.04)` — Altar left base
  - `8`: `(0.38, -0.64, -0.04)` — Altar right base
- **Edges**: `[[0,1], [1,2], [3,4], [3,5], [3,6], [4,6], [5,6], [6,7], [6,8], [7,8]]`

---

### Triad C — Guardian 3 & Charges (Emerald / Viridian-Green Nebula)

#### 09. The Thief (`constellation_09`, Guardian)
- **Node Count**: **11 nodes** (10 star orbs + 1 Dominion Planet `n0` = Eye of the Thief)
- **Iconic Silhouette**: Agile hooded rogue crouched in dynamic forward stride—hooded head (`n0`), hunched shoulders (`n1–n2`), forward dagger/reaching hand (`n3–n4`), trailing concealed blade (`n5–n6`), billowing cloak tail (`n7`), coiled torso (`n8`), and crouched legs (`n9–n10`).
- **Nodes `(u, v, dz)`**:
  - `0 [D]`: `(0.18, 0.66, +0.05)` — Hood / Eye of the Thief (Dominion Planet)
  - `1`: `(-0.10, 0.42, +0.02)` — Back shoulder
  - `2`: `(0.34, 0.38, +0.03)` — Lead shoulder
  - `3`: `(0.64, 0.46, +0.05)` — Forward hand
  - `4`: `(0.82, 0.60, +0.06)` — Lead dagger tip
  - `5`: `(-0.42, 0.14, +0.01)` — Trailing hand
  - `6`: `(-0.68, 0.04, +0.02)` — Back dagger tip
  - `7`: `(-0.62, 0.56, -0.03)` — Billowing cloak crest
  - `8`: `(0.00, -0.02, -0.01)` — Coiled hip
  - `9`: `(0.44, -0.58, -0.03)` — Lead foot
  - `10`: `(-0.46, -0.66, -0.05)` — Trailing foot
- **Edges**: `[[0,1], [0,2], [1,2], [2,3], [3,4], [1,5], [5,6], [1,7], [1,8], [2,8], [8,9], [8,10]]`

#### 10. The Lover (`constellation_10`, Charge of Thief)
- **Node Count**: **10 nodes**
- **Iconic Silhouette**: Two facing, intertwined figures forming a graceful symmetrical arch / embrace.
- **Nodes `(u, v, dz)`**:
  - `0`: `(-0.22, 0.68, +0.04)` — Left figure head
  - `1`: `(0.22, 0.68, +0.04)` — Right figure head
  - `2`: `(-0.42, 0.34, +0.02)` — Left outer shoulder
  - `3`: `(0.42, 0.34, +0.02)` — Right outer shoulder
  - `4`: `(0.00, 0.24, +0.05)` — Clasped hands / heart nexus
  - `5`: `(-0.26, -0.10, -0.01)` — Left waist
  - `6`: `(0.26, -0.10, -0.01)` — Right waist
  - `7`: `(-0.46, -0.66, -0.04)` — Left base
  - `8`: `(0.46, -0.66, -0.04)` — Right base
  - `9`: `(0.00, -0.42, -0.02)` — Intertwined center
- **Edges**: `[[0,1], [0,2], [1,3], [0,4], [1,4], [2,5], [3,6], [4,5], [4,6], [5,9], [6,9], [5,7], [6,8]]`

#### 11. The Shadow (`constellation_11`, Charge of Thief)
- **Node Count**: **8 nodes**
- **Iconic Silhouette**: Asymmetric hooded phantom / crescent-shrouded wraith drifting diagonally with a sweeping cloak curve.
- **Nodes `(u, v, dz)`**:
  - `0`: `(-0.08, 0.76, +0.04)` — Hood peak
  - `1`: `(-0.34, 0.44, +0.02)` — Cowl left
  - `2`: `(0.24, 0.48, +0.03)` — Cowl right
  - `3`: `(-0.56, -0.02, -0.01)` — Sweeping cloak wing
  - `4`: `(0.04, 0.06, +0.01)` — Phantom core
  - `5`: `(0.46, -0.10, +0.02)` — Reaching shadow hand
  - `6`: `(-0.38, -0.66, -0.05)` — Cloak tail left
  - `7`: `(0.18, -0.70, -0.04)` — Cloak tail right
- **Edges**: `[[0,1], [0,2], [1,3], [1,4], [2,4], [4,5], [3,6], [4,6], [4,7], [6,7]]`

#### 12. The Tower (`constellation_12`, Charge of Thief)
- **Node Count**: **9 nodes**
- **Iconic Silhouette**: Tall vertical fortress spire / obelisk with pointed pinnacle (`n0`), twin battlement shoulders (`n1–n2`), vertical shaft (`n3–n6`), and flared foundation (`n7–n8`).
- **Nodes `(u, v, dz)`**:
  - `0`: `(0.00, 0.88, +0.06)` — Spire pinnacle
  - `1`: `(-0.24, 0.56, +0.03)` — Left battlement
  - `2`: `(0.24, 0.56, +0.03)` — Right battlement
  - `3`: `(-0.18, 0.14, +0.01)` — Upper shaft left
  - `4`: `(0.18, 0.14, +0.01)` — Upper shaft right
  - `5`: `(-0.24, -0.32, -0.02)` — Lower shaft left
  - `6`: `(0.24, -0.32, -0.02)` — Lower shaft right
  - `7`: `(-0.48, -0.76, -0.04)` — Left foundation corner
  - `8`: `(0.48, -0.76, -0.04)` — Right foundation corner
- **Edges**: `[[0,1], [0,2], [1,2], [1,3], [2,4], [3,4], [3,5], [4,6], [5,6], [5,7], [6,8], [7,8]]`

---

### 13th Wandering Constellation — The Serpent (`wandering_unstar_13`)

- **Canonical Lore Count `[L]`**: **Exact 13 Unstars** (*36 Lessons of Vivec, Sermon 33*: *"the Scaled Blanket, made of not-stars, whose number is thirteen"*).
- **Iconic Silhouette**: Sinuous coiled/striking serpent spanning an S-curve across the sky—triangulated viper head with twin fang/eye tips (`u0–u2`), undulating upper hood & dorsal coil (`u3–u6`), deep mid-body loop (`u7–u9`), and tapered rattling tail (`u10–u12`).
- **Base Rest-Pose Nodes `(u, v, dz)`** (all nodes `0..12` are **`[U]` Unstars**):
  - `0 [U]`: `(0.62, 0.72, +0.07)` — Viper snout / strike tip
  - `1 [U]`: `(0.38, 0.82, +0.06)` — Crown / left eye
  - `2 [U]`: `(0.44, 0.54, +0.05)` — Jaw / right fang
  - `3 [U]`: `(0.12, 0.62, +0.04)` — Neck bend
  - `4 [U]`: `(-0.24, 0.74, +0.03)` — Upper coil crest
  - `5 [U]`: `(-0.56, 0.50, +0.01)` — Upper coil turn
  - `6 [U]`: `(-0.34, 0.16, +0.02)` — Mid-spine inflection
  - `7 [U]`: `(0.14, 0.08, +0.04)` — Central coil bulge
  - `8 [U]`: `(0.52, -0.18, +0.02)` — Lower coil turn
  - `9 [U]`: `(0.24, -0.48, -0.01)` — Lower belly curve
  - `10 [U]`: `(-0.22, -0.46, -0.03)` — Tail curve
  - `11 [U]`: `(-0.60, -0.66, -0.05)` — Tail taper
  - `12 [U]`: `(-0.86, -0.82, -0.06)` — Tail tip
- **Edges**: `[[0,1], [0,2], [1,2], [1,3], [2,3], [3,4], [4,5], [5,6], [6,7], [7,8], [8,9], [9,10], [10,11], [11,12]]`

#### Unstar Visual & Slither Kinematics Spec `[L][M][V]`
1. **Dark Void-Core Anti-Star Material**:
   - **Core**: Pitch obsidian/void-black (`#030207`), occluding background stars directly behind it (negative/absorptive luminance — *"a mark on nothing"*).
   - **Rim Corona**: Sharp Fresnel-inverted accretion halo in venomous ultraviolet-magenta (`#8A2BE2`) fading to sickly astral-emerald (`#1E8C62`) at outer edge, pulsing asynchronously with fixed stars.
   - **Connecting Filaments**: Dark-violet / bruised-indigo translucent wisps (`#4B1E6D`, `alpha ~ 0.35`) with subtle chromatic distortion rather than crisp white-gold Aetherial threads.
2. **Autonomous Slithering & Wandering Motion `[L][M]`**:
   - **Macro-Drift**: The Serpent's tangent frame center $(\lambda_S(t), \varphi_S(t))$ precesses slowly along a tilted wandering great-circle trajectory around the celestial sphere, periodically passing close to ("threatening") each of the 12 fixed constellations.
   - **Micro-Undulation (Relative Unstar Motion)**: Unlike fixed stars (which stay locked in rigid formation), each Unstar $k \in \{0,\dots,12\}$ oscillates perpendicular to the local spine tangent $\mathbf{n}_k$:
     $$\mathbf{p}_k(t) = \mathbf{p}_{k,0} + A_{\text{slither}} \sin\!\left(\omega t - k \cdot \Delta\phi\right)\mathbf{n}_k + A_z \cos\!\left(0.7\omega t - k \cdot \Delta\phi\right)\hat{\mathbf{r}}$$
     producing organic 3D serpentine slithering both across the sky and in radial depth.

---

## 4. Visual Aesthetics Synthesis (Skyrim × ESO × TES: Legends)

| Visual Layer | Reference Inspiration | WebGL2 / Three.js Implementation Guideline |
| :--- | :--- | :--- |
| **3D Star Orbs** | Skyrim Skill Sky / ESO Champion UI | Instanced 3D spherical orbs (or raymarched sphere billboards with true depth-write & radial depth spread $\pm 8\%$), white-hot core + soft Gaussian corona + subtle 4-point diffraction cross for brightest nodes. |
| **Dominion Planets** | *Cosmology* / Imperial Orrery | Rendered on `n0` of the 3 Guardian constellations as slightly larger ($1.8\times$) luminous planetary spheres with subtle warm/metallic orbital halo rings. |
| **Constellation Filaments** | *TES: Legends* CG / Skyrim Skill Sky | Anti-aliased additive `LineSegments` (or screen-space quad ribbons) tapering in opacity at endpoints; subtle breathing pulse (`0.15–0.35 Hz`). |
| **Triad Nebulae** | Skyrim Skill Sky / Sovngarde Skybox | Volumetric multi-octave 3D noise clouds localized behind each Guardian triad: Crimson-Amber (Triad A), Cobalt-Cyan (Triad B), Emerald-Viridian (Triad C), kept low-saturation (`alpha <= 0.22`) so dark void remains legible. |
| **Unstar Anti-Apertures** | Sermon 33 / ESO Craglorn Serpent | Absorptive obsidian core (`depthTest: true`) + venomous violet/emerald Fresnel rim + dark-distortion trail along the 13-node slithering spline. |

---

## 5. Zero-IP-Hardcoding Generic Mapping Table (`tests/test_purity_gate.py` Compliant)

> **Purity Gate Audit**: `tests/test_purity_gate.py` enforces zero forbidden tokens in Zone A (`world_sandbox/kernel/`, `packs/standard/`, `runtime/`, `plugins/builtin/`, `api/`, top-level `web/static/*.js`, etc.)—including `tamriel`, `nirn`, `mundus`, `oblivion`, `aetherius`, `daedra`, `aedra`, `skyrim`, `morrowind`, `non_euclidean`, `solar_system`, `world_tree`, etc.
> Engine code and data schemas in `world_sandbox/` **MUST** exclusively use the generic identifiers in Column 2–4 below.

| Lore Reference *(docs/ ONLY)* | Engine Generic ID (`world_sandbox/`) | Cluster Role | Triad / Sector ID | Special Node / Parameter Key |
| :--- | :--- | :--- | :--- | :--- |
| Magnus (Sun) | `solar_aperture_primary` | `primary_aperture` | `celestial_vault` | `aperture_kind: "prismatic_solar_orb"` |
| Magna Ge Stars | `background_aperture_field` | `ambient_shell` | `celestial_vault` | `radial_depth_spread: 0.08` |
| The Warrior | `constellation_01` | `guardian_anchor` | `triad_sector_a` | `dominion_node: "anchor_body_a"` (`n0`) |
| The Lady | `constellation_02` | `subordinate_charge` | `triad_sector_a` | `node_count: 9` |
| The Steed | `constellation_03` | `subordinate_charge` | `triad_sector_a` | `node_count: 10` |
| The Lord | `constellation_04` | `subordinate_charge` | `triad_sector_a` | `node_count: 10` |
| The Mage | `constellation_05` | `guardian_anchor` | `triad_sector_b` | `dominion_node: "anchor_body_b"` (`n0`), `triad_cluster: [5,6,7]` |
| The Apprentice | `constellation_06` | `subordinate_charge` | `triad_sector_b` | `node_count: 8` |
| The Atronach | `constellation_07` | `subordinate_charge` | `triad_sector_b` | `node_count: 10` |
| The Ritual | `constellation_08` | `subordinate_charge` | `triad_sector_b` | `node_count: 9` |
| The Thief | `constellation_09` | `guardian_anchor` | `triad_sector_c` | `dominion_node: "anchor_body_c"` (`n0`) |
| The Lover | `constellation_10` | `subordinate_charge` | `triad_sector_c` | `node_count: 10` |
| The Shadow | `constellation_11` | `subordinate_charge` | `triad_sector_c` | `node_count: 8` |
| The Tower | `constellation_12` | `subordinate_charge` | `triad_sector_c` | `node_count: 9` |
| The Serpent (13 Unstars) | `wandering_unstar_13` | `wandering_anomaly` | `unbounded_drift` | `node_count: 13`, `aperture_kind: "void_core_anti_star"`, `motion_mode: "autonomous_slither"` |

### Recommended Generic Config Schema (`world_sandbox/` Ready)

```json
{
  "celestial_shell": {
    "mean_radius": 920.0,
    "radial_depth_spread": 0.08,
    "solar_aperture_primary": {
      "angular_radius_scale": 8.0,
      "core_emissive_hdr": 3.2,
      "prism_rim_enabled": true
    },
    "triad_palettes": {
      "triad_sector_a": "#D94A2B",
      "triad_sector_b": "#3388E6",
      "triad_sector_c": "#2EB872",
      "unbounded_drift": "#5C1F78"
    },
    "wandering_unstar_13": {
      "node_count": 13,
      "core_color": "#030207",
      "rim_color_inner": "#8A2BE2",
      "rim_color_outer": "#1E8C62",
      "slither_amplitude": 0.06,
      "slither_frequency_hz": 0.22,
      "great_circle_drift_rad_per_sec": 0.004
    }
  }
}
```

---

## 6. Authoritative Source Index

- **General:Cosmology (Temple Zero / Michael Kirkbride, 1999)** — Stars as bridges/tears to Aetherius, Magnus as largest tear, Dominion Planets (Akatosh, Julianos, Arkay), 13 constellations, Unstars:
  - Imperial Library: `https://www.imperial-library.info/content/cosmology`
  - Imperial Library (Astronomy & Astrology): `https://www.imperial-library.info/content/astronomy-and-astrology`
- **UESP Lore References**:
  - `https://en.uesp.net/wiki/Lore:Astronomy`
  - `https://en.uesp.net/wiki/Lore:Constellations`
  - `https://en.uesp.net/wiki/Lore:Stars`
  - `https://en.uesp.net/wiki/Lore:The_Serpent`
  - `https://en.uesp.net/wiki/Lore:Magna_Ge`
  - `https://en.uesp.net/wiki/Lore:Celestial`
  - `https://en.uesp.net/wiki/Skyrim:Skills`
- **In-Game Primary Texts**:
  - *The Firmament* (Morrowind / Oblivion / Skyrim / ESO / Redguard) — 3 Guardians, 9 Charges, 12 Seasons, wandering Serpent.
  - *36 Lessons of Vivec, Sermon 33* (Morrowind) — *"the Scaled Blanket, made of not-stars, whose number is thirteen"*.
  - *Exegesis of Merid-Nunda* (ESO) — Magna Ge / Star-Orphans (Mnemoli, Merid-Nunda) and the light of Magnus.
  - *ESO Craglorn Celestial Questline & Sanctum Ophidia* — Living Celestials (Warrior, Mage, Thief, Serpent) and Apex Stones.
- **Visual & Skybox Analysis References**:
  - r/teslore 3D Star-Orb Compilation (Skyrim Skill Sky, Apocrypha, ESO *Orb of Magnus*, Khajiiti *Aether Prism*): `https://www.reddit.com/r/teslore/comments/hh0gyi/stars_are_not_just_flat_holesportals_to_aetherius/`
  - Skyrim Lore-Based Skybox & Stargazing Analysis (Leftover Lore — Mage 3-star staff orb, 45° skybox tilt, seasonal cycle): `https://www.youtube.com/watch?v=oTTZFS1i_YQ`
  - ESO Mundus Stones & Celestial Style Lore: `https://elderscrollsonline.wiki.fextralife.com/Mundus_Stones`
  - *The Elder Scrolls: Legends* Constellation Ranked Ladder & Serpent: `https://www.pcgamer.com/elder-scrolls-legends-tips/`
