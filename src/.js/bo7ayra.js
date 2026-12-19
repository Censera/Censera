(() => {
  if (document.getElementById("bo7yra-bg")) return;

  const cores = navigator.hardwareConcurrency || 4;
  const memory = navigator.deviceMemory;
  const veryLowEnd = cores <= 2 && Number.isFinite(memory) && memory <= 2;
  const lowEnd = cores <= 4 || (Number.isFinite(memory) && memory <= 4);
  const staticMode = veryLowEnd;
  const renderScale = veryLowEnd ? 0.65 : lowEnd ? 0.75 : 1.0;
  const frameInterval = 1000 / (lowEnd ? 20 : 30);
  const renderDpr = () => Math.min(devicePixelRatio || 1, 1.25) * renderScale;

  const canvas = document.createElement("canvas");
  canvas.id = "bo7yra-bg";
  canvas.setAttribute("aria-hidden", "true");
  canvas.setAttribute("role", "presentation");
  document.body.prepend(canvas);

  function revealCanvas() {
    requestAnimationFrame(() => {
      canvas.classList.add("is-ready");
    });
  }

  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
    preserveDrawingBuffer: false,
  });

  const fallback2D = () => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const paint = () => {
      const dpr = renderDpr();
      const w = (canvas.width = Math.max(1, Math.floor(innerWidth * dpr)));
      const h = (canvas.height = Math.max(1, Math.floor(innerHeight * dpr)));

      ctx.clearRect(0, 0, w, h);

      const gradient = ctx.createLinearGradient(0, 0, w, h);
      gradient.addColorStop(0.0, "#242120");
      gradient.addColorStop(0.035, "#36312f");
      gradient.addColorStop(0.09, "#839c7a");
      gradient.addColorStop(0.23, "#9cb793");
      gradient.addColorStop(0.25, "#769f93");
      gradient.addColorStop(0.27, "#92b9ad");
      gradient.addColorStop(0.3, "#9cb793");
      gradient.addColorStop(0.53, "#cb9168");
      gradient.addColorStop(0.7, "#e2aa82");
      gradient.addColorStop(0.87, "#c6685d");
      gradient.addColorStop(0.91, "#db8177");
      gradient.addColorStop(0.94, "#a27886");
      gradient.addColorStop(0.955, "#bc919f");
      gradient.addColorStop(0.975, "#db8177");

      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
    };

    paint();
    addEventListener("resize", paint, { passive: true });
  };

  const vertexSource = `
attribute vec2 position;
varying vec2 v_uv;

void main() {
    v_uv = position * 0.5 + 0.5;
    gl_Position = vec4(position, 0.0, 1.0);
}
`;

  const sceneSource = `
precision highp float;

varying vec2 v_uv;
uniform vec2 u_resolution;
uniform float u_time;
uniform vec2 u_seed;

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float grainHash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);

    f = f * f * (3.0 - 2.0 * f);

    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));

    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
    float value = 0.0;
    float amplitude = 0.5;

    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);

    for (int i = 0; i < 5; i++) {
        value += amplitude * noise(p);
        p = rot * p * 2.02 + 17.13;
        amplitude *= 0.5;
    }

    return value;
}

vec3 rgb(float r, float g, float b) {
    return vec3(r, g, b) / 255.0;
}

vec3 blend(float x, float a, float b, vec3 from, vec3 to) {
    return mix(from, to, smoothstep(a, b, x));
}

vec3 palette(float x) {
    vec3 black        = rgb(36.0, 33.0, 32.0);
    vec3 brightBlack  = rgb(54.0, 49.0, 47.0);

    vec3 green        = rgb(131.0, 156.0, 122.0);
    vec3 brightGreen  = rgb(156.0, 183.0, 147.0);

    vec3 yellow       = rgb(203.0, 145.0, 104.0);
    vec3 brightYellow = rgb(226.0, 170.0, 130.0);

    vec3 red           = rgb(198.0, 104.0, 93.0);
    vec3 brightRed     = rgb(219.0, 129.0, 119.0);

    vec3 cyan          = rgb(118.0, 159.0, 147.0);
    vec3 brightCyan    = rgb(146.0, 185.0, 173.0);
    vec3 magenta       = rgb(162.0, 120.0, 134.0);
    vec3 brightMagenta = rgb(188.0, 145.0, 159.0);

    x = clamp(x, 0.0, 1.0);

    if (x < 0.020)
        return blend(x, 0.000, 0.020, black, yellow);

    if (x < 0.065)
        return blend(x, 0.020, 0.065, yellow, cyan);

    if (x < 0.230)
        return blend(x, 0.065, 0.230, cyan, brightYellow);

    if (x < 0.245)
        return blend(x, 0.230, 0.245, brightYellow, green);

    if (x < 0.260)
        return blend(x, 0.245, 0.260, green, brightGreen);

    if (x < 0.285)
        return blend(x, 0.260, 0.285, brightMagenta, black);

    if (x < 0.560)
        return blend(x, 0.285, 0.560, black, yellow);

    if (x < 0.730)
        return blend(x, 0.560, 0.730, yellow, brightRed);

    if (x < 0.885)
        return blend(x, 0.730, 0.885, brightRed, red);

    if (x < 0.915)
        return blend(x, 0.885, 0.915, red, brightMagenta);

    if (x < 0.930)
        return blend(x, 0.915, 0.930, brightMagenta, magenta);

    if (x < 0.945)
        return blend(x, 0.930, 0.945, magenta, cyan);

    if (x < 0.965)
        return blend(x, 0.945, 0.965, cyan, black);

    return brightRed;
}

vec3 renderScene(vec2 uv) {
    vec2 p = (uv - 0.5) * vec2(u_resolution.x / u_resolution.y, 1.0);
    vec2 fieldP = p + u_seed;

    float t = u_time * 0.026;

    vec2 drift = vec2(t * 0.24, -t * 0.17);

    vec2 warpA = vec2(
        fbm(fieldP * 0.92 + drift + vec2(1.7, 4.2)),
        fbm(fieldP * 0.92 - drift + vec2(8.1, 2.6))
    );

    vec2 warped = fieldP * 0.92 + (warpA - 0.5) * 2.35;

    vec2 warpB = vec2(
        fbm(warped * 0.78 + vec2(5.3, 1.4) + drift * 0.65),
        fbm(warped * 0.78 + vec2(2.2, 7.8) - drift * 0.55)
    );

    vec2 q = warped + (warpB - 0.5) * 1.25;

    float large = fbm(q * 1.12 + vec2(0.0, t * 0.12));
    float medium = fbm(q * 1.95 + vec2(4.7, 2.3) - t * 0.10);
    float detail = fbm(q * 3.35 + vec2(8.4, 6.1) + t * 0.08);

    float field = large * 0.66 + medium * 0.25 + detail * 0.09;

    float colourIndex = smoothstep(
        0.285,
        0.715,
        field + (warpA.x - warpA.y) * 0.035
    );

    vec3 color = palette(colourIndex);

    float vignette = 1.0 - smoothstep(
        0.34,
        1.34,
        length(p * vec2(0.72, 0.92))
    );

    color *= 0.88 + 0.12 * vignette;

    vec2 pixel = floor(gl_FragCoord.xy);

    float g1 = grainHash(pixel);
    float g2 = grainHash(pixel + vec2(17.0, 59.4));
    float g3 = grainHash(pixel + vec2(63.7, 11.3));

    float grain = g1 + g2 + g3 - 1.5;

    color = color * (1.0 + grain * 0.08) + vec3(grain * 0.009);

    return clamp(color, 0.0, 1.0);
}

void main() {
    gl_FragColor = vec4(renderScene(v_uv), 1.0);
}
`;

  const blurSource = `
precision highp float;

varying vec2 v_uv;

uniform sampler2D u_source;
uniform vec2 u_resolution;
uniform float u_radius;
uniform float u_mode;
uniform float u_time;

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);

    f = f * f * (3.0 - 2.0 * f);

    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));

    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
    float value = 0.0;
    float amplitude = 0.5;

    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);

    for (int i = 0; i < 3; i++) {
        value += amplitude * noise(p);
        p = rot * p * 2.02 + 17.13;
        amplitude *= 0.5;
    }

    return value / 0.875;
}

float luminance(vec3 color) {
    return dot(color, vec3(0.2126, 0.7152, 0.0722));
}

void addFluidTap(
    vec2 offset,
    float spatialWeight,
    vec3 center,
    inout vec3 sum,
    inout float weightSum
) {
    vec2 sampleUV = clamp(
        v_uv + offset,
        vec2(0.001),
        vec2(0.999)
    );

    vec3 sampleColor = texture2D(u_source, sampleUV).rgb;

    vec3 difference = sampleColor - center;
    float colorDistance = dot(difference, difference);

    float adhesion = exp(-colorDistance * 11.0);
    float weight = spatialWeight * mix(0.12, 1.0, adhesion);

    sum += sampleColor * weight;
    weightSum += weight;
}

void main() {
    vec2 texel = 1.0 / u_resolution;
    vec3 center = texture2D(u_source, v_uv).rgb;

    if (u_mode < 0.5) {
        vec2 r = u_radius / u_resolution;

        vec3 sum = center * 0.20;

        sum += texture2D(u_source, v_uv + vec2( r.x, 0.0)).rgb * 0.12;
        sum += texture2D(u_source, v_uv + vec2(-r.x, 0.0)).rgb * 0.12;
        sum += texture2D(u_source, v_uv + vec2(0.0,  r.y)).rgb * 0.12;
        sum += texture2D(u_source, v_uv + vec2(0.0, -r.y)).rgb * 0.12;

        vec2 d = r * 0.72;

        sum += texture2D(u_source, v_uv + vec2( d.x,  d.y)).rgb * 0.08;
        sum += texture2D(u_source, v_uv + vec2(-d.x,  d.y)).rgb * 0.08;
        sum += texture2D(u_source, v_uv + vec2( d.x, -d.y)).rgb * 0.08;
        sum += texture2D(u_source, v_uv + vec2(-d.x, -d.y)).rgb * 0.08;

        gl_FragColor = vec4(sum, 1.0);
        return;
    }

    float aspect = u_resolution.x / u_resolution.y;

    vec2 p = v_uv * vec2(aspect, 1.0);
    vec2 drift = vec2(u_time * 0.018, -u_time * 0.013);

    float field = fbm(p * 4.2 + drift);

    float fieldX = fbm(
        (p + vec2(0.008, 0.0)) * 4.2 + drift
    );

    float fieldY = fbm(
        (p + vec2(0.0, 0.008)) * 4.2 + drift
    );

    vec2 flowGradient = vec2(
        fieldX - field,
        fieldY - field
    );

    vec2 curlDirection = normalize(
        vec2(-flowGradient.y, flowGradient.x)
        + vec2(0.0001, 0.0002)
    );

    float left = luminance(
        texture2D(u_source, v_uv - vec2(texel.x * 2.0, 0.0)).rgb
    );

    float right = luminance(
        texture2D(u_source, v_uv + vec2(texel.x * 2.0, 0.0)).rgb
    );

    float down = luminance(
        texture2D(u_source, v_uv - vec2(0.0, texel.y * 2.0)).rgb
    );

    float up = luminance(
        texture2D(u_source, v_uv + vec2(0.0, texel.y * 2.0)).rgb
    );

    vec2 colorGradient = vec2(
        right - left,
        up - down
    );

    float edgeStrength = smoothstep(
        0.003,
        0.045,
        length(colorGradient)
    );

    vec2 colorTangent = normalize(
        vec2(-colorGradient.y, colorGradient.x)
        + vec2(0.0001, 0.0002)
    );

    vec2 direction = normalize(
        mix(curlDirection, colorTangent, edgeStrength * 0.72)
    );

    vec2 axis = direction * (u_radius * 1.65 / u_resolution);

    vec2 side = vec2(-direction.y, direction.x)
        * (u_radius * 0.28 / u_resolution);

    float phase = field * 6.28318 + u_time * 0.22;

    vec3 sum = center * 0.20;
    float weightSum = 0.20;

    addFluidTap(
        axis * -1.35 + side * sin(phase - 2.0) * 0.42,
        0.04, center, sum, weightSum
    );

    addFluidTap(
        axis * -0.95 + side * sin(phase - 1.3) * 0.28,
        0.08, center, sum, weightSum
    );

    addFluidTap(
        axis * -0.55 + side * sin(phase - 0.6) * 0.16,
        0.13, center, sum, weightSum
    );

    addFluidTap(
        axis * -0.22 + side * sin(phase - 0.2) * 0.07,
        0.16, center, sum, weightSum
    );

    addFluidTap(
        axis * 0.22 + side * sin(phase + 0.2) * 0.07,
        0.16, center, sum, weightSum
    );

    addFluidTap(
        axis * 0.55 + side * sin(phase + 0.6) * 0.16,
        0.13, center, sum, weightSum
    );

    addFluidTap(
        axis * 0.95 + side * sin(phase + 1.3) * 0.28,
        0.08, center, sum, weightSum
    );

    addFluidTap(
        axis * 1.35 + side * sin(phase + 2.0) * 0.42,
        0.04, center, sum, weightSum
    );

    vec3 stretched = sum / max(weightSum, 0.0001);

    gl_FragColor = vec4(
        mix(center, stretched, 0.86),
        1.0
    );
}
`;

  const compositeSource = `
precision highp float;

varying vec2 v_uv;

uniform sampler2D u_scene;
uniform sampler2D u_orton;
uniform sampler2D u_bloom;

uniform vec2 u_resolution;
uniform float u_time;

uniform vec2 u_pointer;
uniform vec2 u_livePointer;
uniform vec2 u_pointerDirection;
uniform vec2 u_ambient;
uniform vec2 u_trace0;
uniform vec2 u_trace1;
uniform vec2 u_traceStrengths;

uniform float u_pointerStrength;
uniform float u_pointerWake;
uniform float u_ambientStrength;

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);

    f = f * f * (3.0 - 2.0 * f);

    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));

    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm3(vec2 p) {
    float value = 0.0;
    float amplitude = 0.5;

    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);

    for (int i = 0; i < 3; i++) {
        value += amplitude * noise(p);
        p = rot * p * 2.02 + 17.13;
        amplitude *= 0.5;
    }

    return value / 0.875;
}

float directionalWake(
    vec2 uv,
    vec2 center,
    vec2 directionInput,
    float aspect
) {
    vec2 local = (uv - center) * vec2(aspect, 1.0) / 1.5;
    vec2 direction = normalize(
        vec2(directionInput.x * aspect, directionInput.y) + vec2(0.00001, 0.0)
    );
    vec2 side = vec2(-direction.y, direction.x);

    float along = dot(local, direction);
    float across = dot(local, side);

    float body = exp(
        -pow((along + 0.060) / 0.105, 2.0)
        -pow(across / 0.034, 2.0)
    );
    float frontCut = 1.0 - smoothstep(0.005, 0.060, along);

    return body * frontCut;
}

float traceField(vec2 uv, vec2 center, float aspect) {
    vec2 local = (uv - center) * vec2(aspect, 1.0) / 1.25;
    return 1.0 - smoothstep(0.018, 0.105, length(local));
}

void randomOpticalField(
    vec2 uv,
    float aspect,
    out float mask,
    out float kind,
    out float seed,
    out vec2 center
) {
    vec2 gridSize = vec2(clamp(floor(aspect * 2.8), 1.0, 5.0), aspect < 0.8 ? 3.0 : 2.0);
    vec2 cell = floor(uv * gridSize);

    float cellSeed = hash(cell + vec2(13.7, 5.1));
    float period = mix(7.0, 13.0, cellSeed);
    float offset = fract(cellSeed * 53.7) * period;
    float clock = (u_time + offset) / period;
    float eventPhase = fract(clock);
    float eventIndex = floor(clock);

    seed = hash(cell + vec2(eventIndex * 17.17 + 3.1, eventIndex * 31.71 + 8.2));

    vec2 eventPosition = vec2(
        0.36 + 0.28 * fract(seed * 17.13),
        0.36 + 0.28 * fract(seed * 39.71)
    );

    center = (cell + eventPosition) / gridSize;

    vec2 radial = (uv - center) * vec2(aspect, 1.0);
    float radius = mix(0.070, 0.090, fract(seed * 11.73));
    float edgeNoise = sin(radial.x * 37.0 + seed * 19.0)
        * cos(radial.y * 43.0 - seed * 23.0) * 0.004;

    float envelope = smoothstep(0.015, 0.065, eventPhase)
        * (1.0 - smoothstep(0.22, 0.32, eventPhase));

    mask = envelope * (1.0 - smoothstep(
        radius - 0.014,
        radius + 0.018,
        length(radial) + edgeNoise
    ));

    kind = floor(fract(seed * 23.17) * 4.0);
}

float organicPatch(
    vec2 uv,
    vec2 center,
    float radius,
    float phase,
    float aspect
) {
    vec2 local = (uv - center) * vec2(aspect, 1.0);

    vec2 timeDrift = vec2(
        phase * 0.105,
        -phase * 0.078
    );

    vec2 bend = vec2(
        noise(local * 5.2 + timeDrift + vec2(2.3, 7.1)),
        noise(local * 5.2 - timeDrift + vec2(8.4, 1.6))
    );

    vec2 warped = local + (bend - 0.5) * 0.105;

    float edge = fbm3(
        warped * 7.4 + timeDrift + vec2(4.1, 2.8)
    );

    float fineEdge = noise(
        warped * 15.0 - timeDrift * 0.7 + vec2(1.7, 6.2)
    );

    float unevenRadius =
        radius + (edge - 0.5) * 0.095 + (fineEdge - 0.5) * 0.022;

    float distanceFromCenter = length(warped);

    return 1.0 - smoothstep(
        unevenRadius - 0.055,
        unevenRadius + 0.070,
        distanceFromCenter
    );
}

void main() {
    vec3 soft = texture2D(u_orton, v_uv).rgb;
    vec3 liquid = texture2D(u_bloom, v_uv).rgb;

    float phase = u_time;
    float aspect = u_resolution.x / u_resolution.y;

    float cursorOrton = organicPatch(v_uv, u_pointer, 0.205, phase, aspect) * u_pointerStrength;
    float cursorBloom = organicPatch(v_uv, u_pointer, 0.275, phase + 3.7, aspect) * u_pointerStrength;
    float ambientOrton = organicPatch(v_uv, u_ambient, 0.190, phase + 8.2, aspect) * u_ambientStrength;
    float ambientBloom = organicPatch(v_uv, u_ambient, 0.255, phase + 11.9, aspect) * u_ambientStrength;

    float wakeMask = directionalWake(v_uv, u_livePointer, u_pointerDirection, aspect) * u_pointerWake;
    float trace0Mask = traceField(v_uv, u_trace0, aspect) * u_traceStrengths.x;
    float trace1Mask = traceField(v_uv, u_trace1, aspect) * u_traceStrengths.y;
    float traceMask = max(trace0Mask, trace1Mask);

    float ortonMask = max(cursorOrton, ambientOrton);
    float bloomMask = max(cursorBloom, ambientBloom);

    vec2 center = cursorBloom > ambientBloom ? u_pointer : u_ambient;
    vec2 direction = normalize(
        vec2(u_pointerDirection.x * aspect, u_pointerDirection.y) + vec2(0.00001, 0.0)
    );
    vec2 wakeShift = direction * 0.014 * wakeMask / vec2(aspect, 1.0);

    vec2 traceCenter = trace0Mask > trace1Mask ? u_trace0 : u_trace1;
    vec2 traceDelta = (v_uv - traceCenter) * vec2(aspect, 1.0);
    vec2 traceShift = normalize(traceDelta + vec2(0.00001, 0.0))
        * 0.004 * traceMask / vec2(aspect, 1.0);

    vec2 shift = (v_uv - center) * 0.08 * bloomMask + wakeShift + traceShift;

    vec3 sharp = vec3(
        texture2D(u_scene, v_uv + shift).r,
        texture2D(u_scene, v_uv).g,
        texture2D(u_scene, v_uv - shift).b
    );

    vec3 ortonLayer = min(soft * 1.12 + vec3(0.010), vec3(1.0));

    float motionSoftness = max(wakeMask * 0.13, traceMask * 0.055);
    float motionBloom = wakeMask * 0.085 + traceMask * 0.035;

    vec3 color = mix(sharp, ortonLayer, max(ortonMask * 0.30, motionSoftness));
    color = mix(color, liquid, max(bloomMask * 0.62, motionBloom));

    float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color *= mix(0.09, 1.00, smoothstep(0.12, 0.72, luminance));

    float hi = smoothstep(0.45, 0.85, dot(soft, vec3(0.2126, 0.7152, 0.0722)));
    vec3 glow = soft * hi * vec3(1.0, 0.92, 0.82);
    color += glow * (0.9 + 0.8 * bloomMask);

    float opticalMask;
    float opticalKind;
    float opticalSeed;
    vec2 opticalCenter;

    randomOpticalField(
        v_uv,
        aspect,
        opticalMask,
        opticalKind,
        opticalSeed,
        opticalCenter
    );

    if (opticalMask > 0.001) {
        vec2 opticalRadial = (v_uv - opticalCenter) * vec2(aspect, 1.0);
        float opticalDistance = length(opticalRadial);
        vec2 opticalDirection = normalize(opticalRadial + vec2(0.00001, 0.0));
        float opticalPhase = opticalSeed * 6.2831853;

        if (opticalKind < 1.0) {
            float ripple = sin(opticalDistance * 185.0 - u_time * 1.7 + opticalPhase);
            vec2 refractOffset = opticalDirection * ripple * 0.010 * opticalMask;
            vec3 refracted = texture2D(u_scene, v_uv + refractOffset / vec2(aspect, 1.0)).rgb;
            color = mix(color, refracted, opticalMask * 0.88);
        } else if (opticalKind < 2.0) {
            float split = (0.003 + opticalDistance * 0.025) * opticalMask;
            vec2 prismOffset = opticalDirection * split / vec2(aspect, 1.0);
            vec3 prism = vec3(
                texture2D(u_scene, v_uv + prismOffset).r,
                color.g,
                texture2D(u_scene, v_uv - prismOffset).b
            );
            color = mix(color, prism, opticalMask * 0.92);
        } else if (opticalKind < 3.0) {
            float rings = pow(max(0.0, sin(opticalDistance * 205.0 + opticalPhase)), 14.0);
            float angle = atan(opticalRadial.y, opticalRadial.x);
            float spikes = pow(abs(cos(angle * 4.0 + opticalPhase)), 24.0)
                * exp(-opticalDistance * 13.0);
            vec3 spectrum = 0.5 + 0.5 * cos(
                vec3(0.0, 2.0943951, 4.1887902) + opticalPhase
            );
            color += spectrum * (rings * 0.17 + spikes * 0.075) * opticalMask;
        } else {
            vec3 opticalSoft = mix(soft, liquid, 0.58);
            color = mix(color, opticalSoft, opticalMask * 0.72);
            color += glow * opticalMask * 0.55;
        }
    }

    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

  if (!gl) {
    fallback2D();
    return;
  }

  function compile(type, source) {
    const shader = gl.createShader(type);

    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error("Shader compile failed:", gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }

    return shader;
  }

  const vertexShader = compile(gl.VERTEX_SHADER, vertexSource);

  if (!vertexShader) {
    canvas.remove();
    return;
  }

  function makeProgram(fragmentSource) {
    const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
    if (!fragment) return null;

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(fragment);
      return null;
    }

    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, "position");
    gl.linkProgram(program);
    gl.deleteShader(fragment);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error("Program link failed:", gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      return null;
    }

    return program;
  }

  const sceneProgram = makeProgram(sceneSource);
  const blurProgram = makeProgram(blurSource);
  const compositeProgram = makeProgram(compositeSource);
  gl.deleteShader(vertexShader);

  if (!sceneProgram || !blurProgram || !compositeProgram) {
    canvas.remove();
    return;
  }

  const buffer = gl.createBuffer();

  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);

  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );

  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  function bindQuad(program) {
    gl.useProgram(program);
  }

  function makeTarget(width, height) {
    const texture = gl.createTexture();

    gl.bindTexture(gl.TEXTURE_2D, texture);

    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );

    const framebuffer = gl.createFramebuffer();

    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);

    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0,
    );

    const complete =
      gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (!complete) {
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
      throw new Error("Unable to create a WebGL render target.");
    }

    return { texture, framebuffer };
  }

  function destroyTarget(target) {
    if (!target) return;

    gl.deleteFramebuffer(target.framebuffer);
    gl.deleteTexture(target.texture);
  }

  let sceneTarget = null;
  let ortonTarget = null;
  let bloomTarget = null;

  let width = 0;
  let height = 0;

  let halfWidth = 0;
  let halfHeight = 0;

  let frame = 0;
  let start = performance.now();

  const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");

  let reducedMotion = motionQuery.matches;
  let lastRender = 0;
  let hiddenAt = 0;

  const interaction = {
    pointer: [0.5, 0.5],
    pointerClient: [0, 0],
    pointerDirection: [1, 0],
    pointerWake: 0,
    pointerInside: false,
    lastPointerMove: -Infinity,
    lastPointerSample: 0,
    lastTraceAt: -Infinity,
    lastTraceClient: [0, 0],
    lastTracePosition: [0.5, 0.5],
    traces: [
      { position: [0.5, 0.5], start: -Infinity },
      { position: [0.5, 0.5], start: -Infinity },
    ],
    traceStrengths: [0, 0],

    pointerTriggered: false,
    pointerPatch: [0.5, 0.5],
    pointerPatchActive: false,
    pointerPatchStart: 0,
    pointerStrength: 0,

    pointerFadeIn: 1.35,
    pointerHold: 6.0,
    pointerFadeOut: 4.8,

    ambient: [0.5, 0.5],
    ambientStrength: 0,
    ambientActive: false,
    ambientStart: 0,

    ambientFadeIn: 1.6,
    ambientHold: 6.4,
    ambientFadeOut: 4.2,

    nextAmbient: performance.now() + 1600,
    lastFrame: performance.now(),
  };

  function smooth01(value) {
    const x = Math.max(0, Math.min(1, value));
    return x * x * (3 - 2 * x);
  }

  function setPointer(event) {
    if (event.pointerType === "touch") return;

    const x = Math.max(0, Math.min(1, event.clientX / Math.max(1, innerWidth)));

    const y =
      1 - Math.max(0, Math.min(1, event.clientY / Math.max(1, innerHeight)));

    const now = performance.now();

    const entering = !interaction.pointerInside;

    const dx = event.clientX - interaction.pointerClient[0];
    const dy = event.clientY - interaction.pointerClient[1];

    const moved = entering || dx * dx + dy * dy > 1;

    if (!entering && dx * dx + dy * dy > 1) {
      const sampleDelta = Math.max(
        0.008,
        (now - interaction.lastPointerSample) / 1000,
      );
      const directionX = dx / Math.max(1, innerWidth);
      const directionY = -dy / Math.max(1, innerHeight);
      const directionLength = Math.hypot(directionX, directionY);

      if (directionLength > 0.00001) {
        const nextX = directionX / directionLength;
        const nextY = directionY / directionLength;
        const blend = 0.42;
        const blendedX =
          interaction.pointerDirection[0] * (1 - blend) + nextX * blend;
        const blendedY =
          interaction.pointerDirection[1] * (1 - blend) + nextY * blend;
        const blendedLength = Math.hypot(blendedX, blendedY) || 1;

        interaction.pointerDirection[0] = blendedX / blendedLength;
        interaction.pointerDirection[1] = blendedY / blendedLength;
      }

      const speed =
        Math.hypot(dx, dy) /
        Math.max(1, Math.min(innerWidth, innerHeight)) /
        sampleDelta;
      const wakeStrength = 0.08 + 0.62 * smooth01((speed - 0.025) / 0.65);

      interaction.pointerWake = Math.max(interaction.pointerWake, wakeStrength);
    }

    if (entering) {
      interaction.lastTraceClient[0] = event.clientX;
      interaction.lastTraceClient[1] = event.clientY;
      interaction.lastTracePosition[0] = x;
      interaction.lastTracePosition[1] = y;
      interaction.lastTraceAt = -Infinity;
    } else {
      const traceDx = event.clientX - interaction.lastTraceClient[0];
      const traceDy = event.clientY - interaction.lastTraceClient[1];

      if (
        traceDx * traceDx + traceDy * traceDy > 52 * 52 &&
        now - interaction.lastTraceAt > 95
      ) {
        interaction.traces[1].position = interaction.traces[0].position.slice();
        interaction.traces[1].start = interaction.traces[0].start;
        interaction.traces[0].position = interaction.lastTracePosition.slice();
        interaction.traces[0].start = now;
        interaction.lastTraceAt = now;
        interaction.lastTraceClient[0] = event.clientX;
        interaction.lastTraceClient[1] = event.clientY;
        interaction.lastTracePosition[0] = x;
        interaction.lastTracePosition[1] = y;
      }
    }

    interaction.pointer[0] = x;
    interaction.pointer[1] = y;

    interaction.pointerInside = true;

    interaction.pointerClient[0] = event.clientX;
    interaction.pointerClient[1] = event.clientY;
    interaction.lastPointerSample = now;

    if (moved) {
      interaction.lastPointerMove = now;
      interaction.pointerTriggered = false;
    }

    if (reducedMotion && !staticMode) {
      draw(now);
    }
  }

  window.addEventListener("pointermove", setPointer, { passive: true });

  window.addEventListener("pointerdown", setPointer, { passive: true });

  window.addEventListener(
    "mouseout",
    (event) => {
      if (!event.relatedTarget) {
        interaction.pointerInside = false;
        interaction.nextAmbient = performance.now() + 1200;
      }
    },
    { passive: true },
  );

  window.addEventListener("blur", () => {
    interaction.pointerInside = false;
    interaction.nextAmbient = performance.now() + 1200;
  });

  function updateInteraction(now) {
    const delta = Math.min(
      0.1,
      Math.max(0.001, (now - interaction.lastFrame) / 1000),
    );

    interaction.lastFrame = now;

    interaction.pointerWake *= Math.exp(-delta * 2.6);

    for (let i = 0; i < interaction.traces.length; i++) {
      const age = (now - interaction.traces[i].start) / 1000;
      interaction.traceStrengths[i] =
        age >= 1.8 ? 0 : 0.18 * (1 - smooth01(age / 1.8));
    }

    const dwell = interaction.pointerInside
      ? (now - interaction.lastPointerMove) / 1000
      : 0;

    if (
      interaction.pointerInside &&
      !interaction.pointerPatchActive &&
      !interaction.pointerTriggered &&
      dwell >= 0.78
    ) {
      interaction.pointerPatch[0] = interaction.pointer[0];
      interaction.pointerPatch[1] = interaction.pointer[1];

      interaction.pointerPatchStart = now;
      interaction.pointerPatchActive = true;
      interaction.pointerTriggered = true;

      interaction.ambientActive = false;
      interaction.ambientStrength = 0;
    }

    if (interaction.pointerPatchActive) {
      const age = (now - interaction.pointerPatchStart) / 1000;

      const fadeIn = smooth01(age / interaction.pointerFadeIn);

      const fadeOutStart = interaction.pointerFadeIn + interaction.pointerHold;

      const fadeOut =
        1 - smooth01((age - fadeOutStart) / interaction.pointerFadeOut);

      interaction.pointerStrength = fadeIn * fadeOut;

      if (age >= fadeOutStart + interaction.pointerFadeOut) {
        interaction.pointerPatchActive = false;
        interaction.pointerStrength = 0;
      }
    } else {
      interaction.pointerStrength = 0;
    }

    if (!interaction.pointerInside && !interaction.pointerPatchActive) {
      if (!interaction.ambientActive && now >= interaction.nextAmbient) {
        interaction.ambient[0] = 0.14 + Math.random() * 0.72;
        interaction.ambient[1] = 0.16 + Math.random() * 0.68;

        interaction.ambientStart = now;
        interaction.ambientActive = true;
      }

      if (interaction.ambientActive) {
        const age = (now - interaction.ambientStart) / 1000;

        const fadeIn = smooth01(age / interaction.ambientFadeIn);

        const fadeOutStart =
          interaction.ambientFadeIn + interaction.ambientHold;

        const fadeOut =
          1 - smooth01((age - fadeOutStart) / interaction.ambientFadeOut);

        interaction.ambientStrength = fadeIn * fadeOut;

        if (age >= fadeOutStart + interaction.ambientFadeOut) {
          interaction.ambientActive = false;
          interaction.ambientStrength = 0;

          interaction.nextAmbient = now + 6500 + Math.random() * 7000;
        }
      } else {
        interaction.ambientStrength = 0;
      }
    } else if (interaction.pointerInside) {
      interaction.ambientStrength +=
        (0 - interaction.ambientStrength) * Math.min(1, delta * 1.4);

      if (interaction.ambientStrength < 0.002) {
        interaction.ambientActive = false;
      }
    }
  }

  const SCENE_STATE_KEY = "bo7yra:scene";

  function loadSceneState() {
    const create = () => ({
      seed: [Math.random() * 64.0, Math.random() * 64.0],
      elapsed: 0,
    });

    try {
      const saved = JSON.parse(sessionStorage.getItem(SCENE_STATE_KEY));

      if (
        Array.isArray(saved?.seed) &&
        saved.seed.length === 2 &&
        saved.seed.every(Number.isFinite) &&
        Number.isFinite(saved.elapsed) &&
        Number.isFinite(saved.savedAt)
      ) {
        return {
          seed: saved.seed,
          elapsed: Math.max(
            0,
            saved.elapsed + (Date.now() - saved.savedAt) / 1000,
          ),
        };
      }

      const state = create();

      sessionStorage.setItem(
        SCENE_STATE_KEY,
        JSON.stringify({
          ...state,
          savedAt: Date.now(),
        }),
      );

      return state;
    } catch {
      return create();
    }
  }

  const sceneState = loadSceneState();
  const sceneSeed = sceneState.seed;

  start = performance.now() - sceneState.elapsed * 1000;

  function saveSceneState() {
    try {
      sessionStorage.setItem(
        SCENE_STATE_KEY,
        JSON.stringify({
          seed: sceneSeed,
          elapsed: staticMode
            ? sceneState.elapsed
            : Math.max(0, (performance.now() - start) / 1000),
          savedAt: Date.now(),
        }),
      );
    } catch (error) {
      console.warn("Lake state:", error);
    }
  }

  window.addEventListener("pagehide", saveSceneState);

  const sceneUniforms = {
    resolution: gl.getUniformLocation(sceneProgram, "u_resolution"),
    time: gl.getUniformLocation(sceneProgram, "u_time"),
    seed: gl.getUniformLocation(sceneProgram, "u_seed"),
  };

  const blurUniforms = {
    source: gl.getUniformLocation(blurProgram, "u_source"),
    resolution: gl.getUniformLocation(blurProgram, "u_resolution"),
    radius: gl.getUniformLocation(blurProgram, "u_radius"),
    mode: gl.getUniformLocation(blurProgram, "u_mode"),
    time: gl.getUniformLocation(blurProgram, "u_time"),
  };

  const compositeUniforms = {
    scene: gl.getUniformLocation(compositeProgram, "u_scene"),
    orton: gl.getUniformLocation(compositeProgram, "u_orton"),
    bloom: gl.getUniformLocation(compositeProgram, "u_bloom"),
    resolution: gl.getUniformLocation(compositeProgram, "u_resolution"),
    time: gl.getUniformLocation(compositeProgram, "u_time"),
    pointer: gl.getUniformLocation(compositeProgram, "u_pointer"),
    livePointer: gl.getUniformLocation(compositeProgram, "u_livePointer"),
    pointerDirection: gl.getUniformLocation(
      compositeProgram,
      "u_pointerDirection",
    ),
    ambient: gl.getUniformLocation(compositeProgram, "u_ambient"),
    trace0: gl.getUniformLocation(compositeProgram, "u_trace0"),
    trace1: gl.getUniformLocation(compositeProgram, "u_trace1"),
    traceStrengths: gl.getUniformLocation(compositeProgram, "u_traceStrengths"),
    pointerStrength: gl.getUniformLocation(
      compositeProgram,
      "u_pointerStrength",
    ),
    pointerWake: gl.getUniformLocation(compositeProgram, "u_pointerWake"),
    ambientStrength: gl.getUniformLocation(
      compositeProgram,
      "u_ambientStrength",
    ),
  };

  gl.useProgram(blurProgram);
  gl.uniform1i(blurUniforms.source, 0);

  gl.useProgram(compositeProgram);
  gl.uniform1i(compositeUniforms.scene, 0);
  gl.uniform1i(compositeUniforms.orton, 1);
  gl.uniform1i(compositeUniforms.bloom, 2);

  function blur(source, target, radius, mode, time) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);

    gl.viewport(0, 0, halfWidth, halfHeight);

    bindQuad(blurProgram);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, source.texture);

    gl.uniform2f(blurUniforms.resolution, width, height);
    gl.uniform1f(blurUniforms.radius, radius);
    gl.uniform1f(blurUniforms.mode, mode);
    gl.uniform1f(blurUniforms.time, time);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  function draw(now) {
    if (!sceneTarget || !ortonTarget || !bloomTarget) return;

    const elapsed = reducedMotion ? 0.0 : (now - start) / 1000.0;

    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneTarget.framebuffer);

    gl.viewport(0, 0, width, height);

    bindQuad(sceneProgram);

    gl.uniform2f(sceneUniforms.resolution, width, height);

    gl.uniform1f(sceneUniforms.time, elapsed);

    gl.uniform2f(sceneUniforms.seed, sceneSeed[0], sceneSeed[1]);

    gl.drawArrays(gl.TRIANGLES, 0, 6);

    blur(sceneTarget, ortonTarget, 19.0, 0.0, elapsed);
    blur(sceneTarget, bloomTarget, 38.0, 1.0, elapsed);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    gl.viewport(0, 0, width, height);

    bindQuad(compositeProgram);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneTarget.texture);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, ortonTarget.texture);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, bloomTarget.texture);

    gl.uniform2f(compositeUniforms.resolution, width, height);

    gl.uniform1f(compositeUniforms.time, elapsed);

    updateInteraction(now);

    gl.uniform2f(
      compositeUniforms.pointer,
      interaction.pointerPatch[0],
      interaction.pointerPatch[1],
    );

    gl.uniform2f(
      compositeUniforms.livePointer,
      interaction.pointer[0],
      interaction.pointer[1],
    );

    gl.uniform2f(
      compositeUniforms.pointerDirection,
      interaction.pointerDirection[0],
      interaction.pointerDirection[1],
    );

    gl.uniform2f(
      compositeUniforms.ambient,
      interaction.ambient[0],
      interaction.ambient[1],
    );

    gl.uniform2f(
      compositeUniforms.trace0,
      interaction.traces[0].position[0],
      interaction.traces[0].position[1],
    );

    gl.uniform2f(
      compositeUniforms.trace1,
      interaction.traces[1].position[0],
      interaction.traces[1].position[1],
    );

    gl.uniform2f(
      compositeUniforms.traceStrengths,
      interaction.traceStrengths[0],
      interaction.traceStrengths[1],
    );

    gl.uniform1f(
      compositeUniforms.pointerStrength,
      interaction.pointerStrength,
    );

    gl.uniform1f(compositeUniforms.pointerWake, interaction.pointerWake);

    gl.uniform1f(
      compositeUniforms.ambientStrength,
      interaction.ambientStrength,
    );

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  function resize() {
    const dpr = renderDpr();
    const nextWidth = Math.max(1, Math.floor(innerWidth * dpr));
    const nextHeight = Math.max(1, Math.floor(innerHeight * dpr));

    if (nextWidth === width && nextHeight === height) return;

    width = nextWidth;
    height = nextHeight;

    halfWidth = Math.max(1, Math.floor(width * 0.5));
    halfHeight = Math.max(1, Math.floor(height * 0.5));

    canvas.width = width;
    canvas.height = height;

    gl.viewport(0, 0, width, height);

    destroyTarget(sceneTarget);
    destroyTarget(ortonTarget);
    destroyTarget(bloomTarget);

    try {
      sceneTarget = makeTarget(width, height);
      ortonTarget = makeTarget(halfWidth, halfHeight);
      bloomTarget = makeTarget(halfWidth, halfHeight);
    } catch (error) {
      console.error(error);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      canvas.remove();
      return;
    }

    draw(performance.now());
    revealCanvas();
  }

  function animate(now) {
    if (now - lastRender >= frameInterval) {
      draw(now);
      lastRender = now;
    }

    frame = requestAnimationFrame(animate);
  }

  addEventListener("resize", resize, { passive: true });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      hiddenAt = performance.now();
      cancelAnimationFrame(frame);
    } else if (!reducedMotion && !staticMode) {
      const now = performance.now();
      start += now - hiddenAt;
      interaction.lastFrame = now;
      lastRender = 0;
      frame = requestAnimationFrame(animate);
    } else if (!staticMode) {
      draw(performance.now());
    }
  });

  motionQuery.addEventListener("change", (event) => {
    reducedMotion = event.matches;

    cancelAnimationFrame(frame);

    if (staticMode) return;

    if (!reducedMotion && !document.hidden) {
      const now = performance.now();
      interaction.lastFrame = now;
      lastRender = 0;
      frame = requestAnimationFrame(animate);
    } else {
      draw(performance.now());
    }
  });

  canvas.addEventListener(
    "webglcontextlost",
    (event) => {
      event.preventDefault();

      cancelAnimationFrame(frame);
      canvas.remove();
    },
    { once: true },
  );

  resize();

  if (!reducedMotion && !staticMode) {
    frame = requestAnimationFrame(animate);
  }
})();
