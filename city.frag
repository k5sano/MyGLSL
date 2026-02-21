// Endless City Flythrough - glsl-canvas
// High-speed flight through an infinite procedural cityscape

#ifdef GL_ES
precision highp float;
#endif

uniform float u_time;
uniform vec2  u_resolution;

// ── Hash / Noise ──────────────────────────────────────
vec2 hash2(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)),
             dot(p, vec2(269.5, 183.3)));
    return fract(sin(p) * 43758.5453);
}

float hash1(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float hash1f(float p) {
    return fract(sin(p * 127.1) * 43758.5453);
}

// Value noise
float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash1(i);
    float b = hash1(i + vec2(1.0, 0.0));
    float c = hash1(i + vec2(0.0, 1.0));
    float d = hash1(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// ── Building parameters for a grid cell ───────────────
// Each cell on the XZ grid has a building with random height/width
struct BuildingInfo {
    float height;
    float widthX;
    float widthZ;
    float offsetX;
    float offsetZ;
};

BuildingInfo getBuilding(vec2 cell) {
    BuildingInfo b;
    vec2 h = hash2(cell);
    float h1 = hash1(cell + 73.1);
    float h2 = hash1(cell + 137.9);
    float h3 = hash1(cell + 291.3);

    // Height: mix of short and tall buildings
    float hRaw = h.x;
    // Occasionally very tall skyscrapers
    b.height = mix(1.5, 8.0, pow(hRaw, 1.5));
    if (hRaw > 0.85) b.height = mix(12.0, 35.0, (hRaw - 0.85) / 0.15);

    // Width variation within the cell
    b.widthX = mix(0.25, 0.45, h.y);
    b.widthZ = mix(0.25, 0.45, h1);

    // Slight offset within cell
    b.offsetX = mix(-0.05, 0.05, h2);
    b.offsetZ = mix(-0.05, 0.05, h3);

    return b;
}

// ── SDF primitives ────────────────────────────────────
float sdBox(vec3 p, vec3 b) {
    vec3 d = abs(p) - b;
    return min(max(d.x, max(d.y, d.z)), 0.0) + length(max(d, 0.0));
}

// ── City SDF ──────────────────────────────────────────
// Returns (distance, materialID)
// materialID: 0 = ground, 1 = building wall, 2 = window (lit), 3 = window (dark)
vec2 mapCity(vec3 p) {
    float gridSize = 1.0;

    // Ground plane
    float dGround = p.y;
    vec2 res = vec2(dGround, 0.0);

    // Find which grid cells to check (3x3 neighborhood)
    vec2 cellBase = floor(p.xz / gridSize);

    float dMin = 1e5;
    float matId = 1.0;

    for (int i = -1; i <= 1; i++) {
        for (int j = -1; j <= 1; j++) {
            vec2 cell = cellBase + vec2(float(i), float(j));

            // Leave some cells empty for streets
            // Streets run along certain grid lines
            float streetX = mod(cell.x, 4.0);
            float streetZ = mod(cell.y, 4.0);
            if (streetX < 0.0) streetX += 4.0;
            if (streetZ < 0.0) streetZ += 4.0;

            // Every 4th row/column is a street
            if (streetX < 1.0 || streetZ < 1.0) continue;

            BuildingInfo b = getBuilding(cell);

            vec3 cellCenter = vec3(
                (cell.x + 0.5) * gridSize + b.offsetX,
                b.height * 0.5,
                (cell.y + 0.5) * gridSize + b.offsetZ
            );

            vec3 bp = p - cellCenter;
            float d = sdBox(bp, vec3(b.widthX * gridSize, b.height * 0.5, b.widthZ * gridSize));

            if (d < dMin) {
                dMin = d;

                // Determine if this point is a window
                float windowMat = 1.0; // default wall

                // Check if we're on the side of a building (not top)
                if (abs(bp.y) < b.height * 0.5 - 0.05) {
                    // Window grid pattern
                    float wy = mod(p.y - 0.15, 0.5);
                    float wx = 0.0;

                    // Determine which face we're on
                    float absX = abs(bp.x) - b.widthX * gridSize;
                    float absZ = abs(bp.z) - b.widthZ * gridSize;
                    if (abs(absX) < abs(absZ)) {
                        wx = mod(bp.z * 3.0, 0.5);
                    } else {
                        wx = mod(bp.x * 3.0, 0.5);
                    }

                    // Window holes
                    if (wy > 0.1 && wy < 0.38 && wx > 0.1 && wx < 0.38) {
                        // Some windows are lit, some dark
                        float litHash = hash1(cell + floor(vec2(bp.x * 3.0, p.y * 2.0)) * 0.37);
                        // More lights at night, flickering
                        float litChance = 0.5 + 0.2 * sin(u_time * 0.1);
                        windowMat = litHash < litChance ? 2.0 : 3.0;
                    }
                }
                matId = windowMat;
            }
        }
    }

    if (dMin < res.x) {
        res = vec2(dMin, matId);
    }

    return res;
}

// ── Normal calculation ────────────────────────────────
vec3 calcNormal(vec3 p) {
    vec2 e = vec2(0.001, 0.0);
    return normalize(vec3(
        mapCity(p + e.xyy).x - mapCity(p - e.xyy).x,
        mapCity(p + e.yxy).x - mapCity(p - e.yxy).x,
        mapCity(p + e.yyx).x - mapCity(p - e.yyx).x
    ));
}

// ── Ray march ─────────────────────────────────────────
vec2 march(vec3 ro, vec3 rd) {
    float t = 0.0;
    float mat = -1.0;
    for (int i = 0; i < 128; i++) {
        vec3 p = ro + rd * t;
        vec2 h = mapCity(p);
        if (h.x < 0.001) {
            mat = h.y;
            break;
        }
        t += h.x * 0.8; // slightly conservative step
        if (t > 150.0) break;
    }
    return vec2(t, mat);
}

// ── Sky / atmosphere ──────────────────────────────────
vec3 sky(vec3 rd) {
    // Night sky gradient
    float horizon = exp(-4.0 * max(rd.y, 0.0));
    vec3 nightSky = mix(vec3(0.01, 0.01, 0.04), vec3(0.05, 0.03, 0.08), horizon);

    // City glow at horizon
    float glow = exp(-2.0 * abs(rd.y));
    nightSky += vec3(0.15, 0.08, 0.03) * glow * 0.6;

    // Stars
    vec2 starUV = rd.xz / (rd.y + 0.5);
    float star = hash1(floor(starUV * 80.0));
    if (star > 0.98 && rd.y > 0.1) {
        float twinkle = 0.5 + 0.5 * sin(u_time * 3.0 + star * 100.0);
        nightSky += vec3(0.8, 0.9, 1.0) * twinkle * smoothstep(0.98, 1.0, star);
    }

    return nightSky;
}

// ── Window color ──────────────────────────────────────
vec3 windowColor(vec3 p) {
    float h = hash1(floor(p.xz * 3.0) + floor(vec2(p.y * 2.0)));
    // Warm indoor light variations
    vec3 warm1 = vec3(1.0, 0.85, 0.5);   // warm yellow
    vec3 warm2 = vec3(0.5, 0.7, 1.0);    // cool blue (TV/monitor)
    vec3 warm3 = vec3(1.0, 0.6, 0.3);    // orange
    vec3 col = mix(warm1, warm2, step(0.6, h));
    col = mix(col, warm3, step(0.85, h));
    // Slight flicker
    float flicker = 0.9 + 0.1 * sin(u_time * 5.0 + h * 100.0);
    return col * flicker * 1.5;
}

// ── Camera path ───────────────────────────────────────
// Camera flies along streets, making turns at intersections.
// Street grid: buildings occupy cells where mod(cell,4) >= 1 in BOTH axes.
//   → X-streets (running along Z) have centres at x = 0.5, 4.5, 8.5, …
//   → Z-streets (running along X) have centres at z = 0.5, 4.5, 8.5, …
// Lane changes happen ONLY inside Z-cross-street corridors (z in [n*4, n*4+1))
// so the camera never clips through a building.

// Return the street-center X for a given lane index (integer)
float streetCenterX(float laneIdx) {
    return laneIdx * 4.0 + 0.5;
}

// Pick a pseudo-random lane index (0‥maxLanes-1) for segment n
float pickLane(float n) {
    return floor(mod(hash1f(n) * 97.0, 5.0)); // 5 lanes: 0.5, 4.5, 8.5, 12.5, 16.5
}

// Segment timing constants
// Each segment = 16 units along Z at speed 6.0 → ~2.667s travel + 0.5s pause
float segTravelTime() { return 16.0 / 6.0; }  // ~2.667s
float segPauseTime()  { return 0.5; }          // 0.5s intersection stop
float segCycleTime()  { return segTravelTime() + segPauseTime(); }

vec3 cameraPos(float t) {
    float cycle = segCycleTime();
    float segIdx = floor(t / cycle);
    float localT = t - segIdx * cycle;
    float tTravel = segTravelTime();

    // Z: advance during travel phase, freeze during pause
    float distInSeg = min(localT * 6.0, 16.0);
    float z = segIdx * 16.0 + distInSeg;

    // Lane selection
    float lane0 = pickLane(segIdx);
    float lane1 = pickLane(segIdx + 1.0);
    float x0 = streetCenterX(lane0);
    float x1 = streetCenterX(lane1);

    // X: slide to new lane ONLY during the pause phase
    float pauseT = clamp((localT - tTravel) / segPauseTime(), 0.0, 1.0);
    float x = mix(x0, x1, smoothstep(0.0, 1.0, pauseT));

    // Height: gentle bob
    float y = 1.8 + 0.4 * sin(z * 0.07) + 0.2 * sin(z * 0.17);

    return vec3(x, y, z);
}

// ── Main ──────────────────────────────────────────────
void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution.xy) / u_resolution.y;

    // Camera
    float t = u_time;
    vec3 ro = cameraPos(t);

    // ── Segment phase detection ────────────────────────
    float cycle   = segCycleTime();
    float tTravel = segTravelTime();
    float tPause  = segPauseTime();
    float segIdx  = floor(t / cycle);
    float localT  = t - segIdx * cycle;
    float pauseT  = clamp((localT - tTravel) / tPause, 0.0, 1.0); // 0 = travel, 0→1 = turning

    // ── Forward direction ─────────────────────────────
    vec3 forward;
    if (pauseT > 0.001) {
        // Paused at intersection: smoothly rotate toward new lane direction
        float lane0 = pickLane(segIdx);
        float lane1 = pickLane(segIdx + 1.0);
        float dx = streetCenterX(lane1) - streetCenterX(lane0);
        // Yaw sweeps sideways then returns to +Z by pause end
        float turnYaw = sin(pauseT * 3.14159) * atan(dx, 4.0);
        forward = normalize(vec3(sin(turnYaw), 0.0, cos(turnYaw)));
    } else {
        // Normal travel: look forward along +Z
        forward = vec3(0.0, 0.0, 1.0);
    }

    // ── 3-second random camera rotation ───────────────
    float rotPeriod = 3.0;
    float rotIdx  = floor(t / rotPeriod);
    float rotFrac = fract(t / rotPeriod);
    // Smooth envelope: ease in at start, ease out at end
    float rotEnv = smoothstep(0.0, 0.25, rotFrac) * (1.0 - smoothstep(0.75, 1.0, rotFrac));
    // Random target yaw & pitch per period (interpolated)
    float yaw0   = (hash1f(rotIdx)        - 0.5) * 0.7;
    float yaw1   = (hash1f(rotIdx + 1.0)  - 0.5) * 0.7;
    float pitch0 = (hash1f(rotIdx + 99.0) - 0.5) * 0.35;
    float pitch1 = (hash1f(rotIdx + 100.0)- 0.5) * 0.35;
    float randYaw   = mix(yaw0,   yaw1,   rotFrac) * rotEnv;
    float randPitch = mix(pitch0, pitch1,  rotFrac) * rotEnv;
    forward = normalize(forward + vec3(randYaw, randPitch, 0.0));

    vec3 right = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));
    vec3 up = cross(right, forward);

    // Slight camera roll for dynamism
    float roll = sin(t * 0.3) * 0.06;
    vec3 right2 = right * cos(roll) + up * sin(roll);
    vec3 up2 = -right * sin(roll) + up * cos(roll);

    vec3 rd = normalize(forward * 1.5 + right2 * uv.x + up2 * uv.y);

    // Ray march
    vec2 hit = march(ro, rd);
    float dist = hit.x;
    float mat = hit.y;

    vec3 col;

    if (dist > 149.0) {
        col = sky(rd);
    } else {
        vec3 p = ro + rd * dist;
        vec3 n = calcNormal(p);

        if (mat < 0.5) {
            // Ground - wet asphalt
            vec3 groundCol = vec3(0.02, 0.02, 0.025);
            // Wet reflection
            float wetness = 0.4 + 0.3 * vnoise(p.xz * 2.0);
            vec3 reflDir = reflect(rd, n);
            vec3 reflCol = sky(reflDir) * wetness;

            // Road markings
            float lineX = abs(mod(p.x, 4.0) - 0.5);
            float lineZ = mod(p.z, 2.0);
            if (lineX < 0.03 && lineZ < 1.5) {
                groundCol += vec3(0.3, 0.3, 0.2);
            }

            // Street lights reflection
            float streetGrid = mod(p.z, 8.0);
            if (streetGrid < 0.3) {
                float lightDist = abs(mod(p.x, 4.0) - 0.5);
                if (lightDist < 2.0) {
                    groundCol += vec3(1.0, 0.8, 0.4) * exp(-lightDist * 2.0) * 0.3;
                }
            }

            col = groundCol + reflCol * 0.15;
        }
        else if (mat > 1.5 && mat < 2.5) {
            // Lit window
            col = windowColor(p);
        }
        else if (mat > 2.5) {
            // Dark window
            col = vec3(0.01, 0.012, 0.02);
            // Faint reflection of sky
            vec3 reflDir = reflect(rd, n);
            col += sky(reflDir) * 0.05;
        }
        else {
            // Building wall
            vec3 wallCol = vec3(0.04, 0.04, 0.05);
            // Slight variation
            float wallNoise = vnoise(p.xz * 5.0 + p.y * 3.0);
            wallCol *= 0.8 + 0.4 * wallNoise;

            // Ambient lighting from city glow
            float ao = 1.0 - 0.5 * exp(-p.y * 0.3);
            wallCol *= ao;

            // Edge lighting from nearby windows would be complex,
            // just add a subtle rim
            float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
            wallCol += vec3(0.05, 0.04, 0.06) * rim;

            col = wallCol;
        }

        // Street lights (point lights scattered along streets)
        float lightZ = floor(p.z / 8.0) * 8.0 + 4.0;
        float lightX = floor(p.x / 4.0) * 4.0 + 0.5;
        vec3 lightPos = vec3(lightX, 4.0, lightZ);
        float lightDist = length(p - lightPos);
        vec3 lightDir = normalize(lightPos - p);
        float diff = max(dot(n, lightDir), 0.0);
        float atten = 1.0 / (1.0 + lightDist * lightDist * 0.1);
        col += vec3(1.0, 0.85, 0.5) * diff * atten * 0.4;

        // Fog
        float fogAmount = 1.0 - exp(-dist * 0.015);
        vec3 fogCol = vec3(0.06, 0.04, 0.08) + vec3(0.1, 0.06, 0.02) * 0.5;
        col = mix(col, fogCol, fogAmount);
    }

    // Neon sign glow (scattered in the scene)
    // Add volumetric-ish glow along the ray
    float glowAccum = 0.0;
    vec3 neonCol = vec3(0.0);
    for (int i = 0; i < 3; i++) {
        float fi = float(i);
        float nZ = floor((ro.z + 10.0 + fi * 15.0) / 15.0) * 15.0 + 7.0;
        float nX = floor(ro.x / 4.0) * 4.0 + mix(1.5, 2.8, hash1f(nZ));
        float nY = mix(3.0, 7.0, hash1f(nZ + 77.0));
        vec3 neonPos = vec3(nX, nY, nZ);

        vec3 toNeon = neonPos - ro;
        float tNeon = dot(toNeon, rd);
        if (tNeon > 0.0 && tNeon < dist) {
            float neonDist = length(toNeon - rd * tNeon);
            float glow = exp(-neonDist * neonDist * 2.0) * 0.6;

            // Random neon color
            float hueHash = hash1f(nZ * 13.7);
            vec3 nColor;
            if (hueHash < 0.33) nColor = vec3(1.0, 0.1, 0.3); // red/pink
            else if (hueHash < 0.66) nColor = vec3(0.1, 0.5, 1.0); // blue
            else nColor = vec3(0.1, 1.0, 0.5); // green

            // Flicker
            float flick = 0.7 + 0.3 * sin(u_time * 8.0 + hueHash * 50.0);
            neonCol += nColor * glow * flick;
        }
    }
    col += neonCol;

    // Lens flare from bright windows ahead
    float flare = 0.0;
    vec3 fwd = normalize(cameraPos(t + 0.05) - ro);
    float fwdDot = max(dot(rd, fwd), 0.0);
    flare = pow(fwdDot, 128.0) * 0.1;
    col += vec3(1.0, 0.9, 0.7) * flare;

    // Vignette
    vec2 uvScreen = gl_FragCoord.xy / u_resolution.xy;
    float vig = 1.0 - 0.4 * length(uvScreen - 0.5);
    col *= vig;

    // Tone mapping (ACES-ish)
    col = col / (col + 0.5);

    // Gamma
    col = pow(col, vec3(1.0 / 2.2));

    // Subtle color grade - slightly teal shadows, warm highlights
    col.r += 0.02 * (1.0 - col.r);
    col.b += 0.03 * (1.0 - col.b);

    gl_FragColor = vec4(col, 1.0);
}
