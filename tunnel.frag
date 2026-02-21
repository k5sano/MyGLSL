#ifdef GL_ES
precision mediump float;
#endif

uniform vec2 u_resolution;
uniform float u_time;

// ─── ノイズ関数 ──────────────────────────────────
float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);

    return mix(mix(mix(hash(i + vec3(0, 0, 0)), hash(i + vec3(1, 0, 0)), f.x),
                   mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
                   mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

// FBM（フラクタルブラウン運動）
float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    vec3 shift = vec3(100.0);
    for (int i = 0; i < 5; i++) {
        v += a * noise(p);
        p = p * 2.0 + shift;
        a *= 0.5;
    }
    return v;
}

// ─── トンネル中心パス（ねじれ＋蛇行を逆算） ──────────────
vec3 tunnelCenter(float z) {
    // トンネル中心は twisted=(0,0) の位置
    // twisted = rot(twist) * p.xy + sway → (0,0) のとき p.xy = rot(-twist) * (-sway)
    float twist = z * 0.15;
    float ct = cos(-twist);
    float st = sin(-twist);
    float sx = sin(z * 0.08) * 2.0 + sin(z * 0.03) * 3.0;
    float sy = cos(z * 0.06) * 1.5 + cos(z * 0.04) * 2.0;
    vec2 center = mat2(ct, -st, st, ct) * vec2(-sx, -sy);
    return vec3(center, z);
}

// ─── ねじれトンネル SDF ──────────────────────────────
float tunnel(vec3 p) {
    // トンネルは静的（カメラが移動する）

    // ねじれ（Z軸に沿って回転）
    float twist = p.z * 0.15;
    float ct = cos(twist);
    float st = sin(twist);
    vec2 twisted = mat2(ct, -st, st, ct) * p.xy;

    // トンネルの蛇行
    twisted.x += sin(p.z * 0.08) * 2.0 + sin(p.z * 0.03) * 3.0;
    twisted.y += cos(p.z * 0.06) * 1.5 + cos(p.z * 0.04) * 2.0;

    // 基本トンネル形状（円筒の内側）
    float radius = 3.0;
    float d = radius - length(twisted);

    // 岩のディテール（ノイズで凹凸を追加）
    float rock = fbm(p * 0.8) * 1.5;
    rock += fbm(p * 1.6 + vec3(50.0)) * 0.5;
    d -= rock;

    return d;
}

// ─── レイマーチング ──────────────────────────────────
float rayMarch(vec3 ro, vec3 rd) {
    float t = 0.0;
    for (int i = 0; i < 80; i++) {
        vec3 p = ro + rd * t;
        float d = tunnel(p);
        if (d < 0.01) break;
        t += d * 0.5; // 安全係数
        if (t > 50.0) break;
    }
    return t;
}

// ─── 法線計算 ──────────────────────────────────────
vec3 calcNormal(vec3 p) {
    vec2 e = vec2(0.01, 0.0);
    return normalize(vec3(
        tunnel(p + e.xyy) - tunnel(p - e.xyy),
        tunnel(p + e.yxy) - tunnel(p - e.yxy),
        tunnel(p + e.yyx) - tunnel(p - e.yyx)
    ));
}

// ─── 虹色パレット ──────────────────────────────────
vec3 rainbow(float t) {
    return 0.5 + 0.5 * cos(6.2831 * (t + vec3(0.0, 0.33, 0.67)));
}

// ─── メイン ──────────────────────────────────────
void main() {
    vec2 uv = (gl_FragCoord.xy - u_resolution * 0.5) / u_resolution.y;

    // カメラ位置（トンネル中心パスに沿って高速移動）
    float speed = u_time * 8.0;
    vec3 ro = tunnelCenter(speed);

    // 少し先のトンネル中心を見る
    vec3 lookAt = tunnelCenter(speed + 5.0);

    // カメラのねじれに合わせてロール
    float roll = speed * 0.15;
    float cr = cos(roll);
    float sr = sin(roll);

    vec3 forward = normalize(lookAt - ro);
    vec3 right0  = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));
    vec3 up0     = cross(right0, forward);

    // ロール適用
    vec3 right = cr * right0 + sr * up0;
    vec3 up    = -sr * right0 + cr * up0;

    vec3 rd = normalize(forward * 1.5 + right * uv.x + up * uv.y);

    // レイマーチング
    float t = rayMarch(ro, rd);

    // 背景（トンネルの奥の光）
    vec3 color = vec3(0.0);

    if (t < 50.0) {
        vec3 p = ro + rd * t;
        vec3 n = calcNormal(p);

        // 岩の位置に応じた虹色
        float colorPhase = fbm(p * 0.3) * 2.0 + p.z * 0.05 + u_time * 0.3;
        vec3 rockColor = rainbow(colorPhase);

        // 別レイヤーの虹色を重ねて複雑に
        vec3 rockColor2 = rainbow(colorPhase * 0.7 + 0.5 + noise(p * 0.5) * 1.5);
        rockColor = mix(rockColor, rockColor2, 0.4);

        // ライティング
        vec3 lightDir = normalize(vec3(0.0, 0.0, 1.0)); // トンネル前方から光
        float diff = max(dot(n, lightDir), 0.0) * 0.5 + 0.5; // ハーフランバート

        // スペキュラー
        vec3 halfDir = normalize(lightDir - rd);
        float spec = pow(max(dot(n, halfDir), 0.0), 32.0);

        // アンビエントオクルージョン風（距離で暗く）
        float ao = 1.0 - smoothstep(0.0, 30.0, t);

        color = rockColor * diff * ao * 1.2 + vec3(1.0) * spec * 0.3;

        // 奥のフォグ（虹色）
        vec3 fogColor = rainbow(u_time * 0.1 + t * 0.02);
        float fog = 1.0 - exp(-t * 0.04);
        color = mix(color, fogColor * 0.5, fog);
    } else {
        // トンネルの奥：明るい虹色の光
        color = rainbow(u_time * 0.2 + uv.x * 0.5) * 0.3;
    }

    // ビネット
    float vig = 1.0 - length(uv) * 0.5;
    color *= vig;

    // トーンマッピング
    color = color / (color + vec3(1.0));

    // ガンマ補正
    color = pow(color, vec3(1.0 / 2.2));

    gl_FragColor = vec4(color, 1.0);
}
