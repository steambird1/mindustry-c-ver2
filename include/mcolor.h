/*
 mcolor.h : Pack and unpack color support.
 This is not provided as a standard part of Mindustry-C becaue when I write this,
 we don't have unpack color, and thus it seems useless.
*/

#ifndef _MCOLOR_H
#define _MCOLOR_H

struct colorinfo_t {
    float r;
    float g;
    float b;
    float alpha;
};

typedef double color_t;

colorinfo_t rgba(float r, float g, float b, float a) {
    return {r, g, b, a};
}

/*
Keep the asm helpers out of automatic inlining: asm ${...} operands are
resolved in the function's own register scope, which inlining renames.
This is a targeted noinline for these functions only, not a translation-unit
optimization pragma.
*/
#pragma noinline(packcolorw, unpackcolor)
color_t packcolorw(float r, float g, float b, float a) {
    asm("packcolor __return ${r} ${g} ${b} ${a}");
}

color_t packcolor(colorinfo_t colinfo) {
    return packcolorw(colinfo.r, colinfo.g, colinfo.b, colinfo.alpha);
}

colorinfo_t unpackcolor(color_t col) {
    double r;
    double g;
    double b;
    double a;
    asm("unpackcolor ${r} ${g} ${b} ${a} ${col}");
    colorinfo_t out;
    out.r = r;
    out.g = g;
    out.b = b;
    out.alpha = a;
    return out;
}

/*
Normalized RGBA helpers. colorinfo_t components are in [0, 1], matching
packcolor/unpackcolor. These helpers stay in registers and use no memory.
*/
double color__clamp01(double v) {
    if (v < 0.0) return 0.0;
    if (v > 1.0) return 1.0;
    return v;
}

double color__wrap360(double deg) {
    double r = deg % 360.0;
    if (r < 0.0) r += 360.0;
    return r;
}

colorinfo_t color_gray(double value) {
    double v = color__clamp01(value);
    return rgba(v, v, v, 1.0f);
}

colorinfo_t color_with_alpha(colorinfo_t c, double alpha) {
    colorinfo_t out;
    out.r = (float)color__clamp01(c.r);
    out.g = (float)color__clamp01(c.g);
    out.b = (float)color__clamp01(c.b);
    out.alpha = (float)color__clamp01(alpha);
    return out;
}

colorinfo_t color_alpha(colorinfo_t c, double alpha) {
    return color_with_alpha(c, alpha);
}

colorinfo_t color_lerp(colorinfo_t a, colorinfo_t b, double t) {
    t = color__clamp01(t);
    colorinfo_t out;
    out.r = (float)(a.r + (b.r - a.r) * t);
    out.g = (float)(a.g + (b.g - a.g) * t);
    out.b = (float)(a.b + (b.b - a.b) * t);
    out.alpha = (float)(a.alpha + (b.alpha - a.alpha) * t);
    return out;
}

/*
HSV to RGBA. Hue is in degrees and wraps into [0, 360); saturation, value
and alpha are clamped to [0, 1].
*/
colorinfo_t color_hsv(double h, double s, double v, double alpha) {
    h = color__wrap360(h);
    s = color__clamp01(s);
    v = color__clamp01(v);
    alpha = color__clamp01(alpha);

    double c = v * s;
    double hp = h / 60.0;
    double x = c * (1.0 - abs(hp % 2.0 - 1.0));
    double r = 0.0;
    double g = 0.0;
    double b = 0.0;
    if (hp < 1.0) { r = c; g = x; }
    else if (hp < 2.0) { r = x; g = c; }
    else if (hp < 3.0) { g = c; b = x; }
    else if (hp < 4.0) { g = x; b = c; }
    else if (hp < 5.0) { r = x; b = c; }
    else { r = c; b = x; }
    double m = v - c;
    return rgba((float)(r + m), (float)(g + m), (float)(b + m), (float)alpha);
}

/* Common palette colors (normalized RGBA). */
colorinfo_t color_white() { return rgba(1.0f, 1.0f, 1.0f, 1.0f); }
colorinfo_t color_black() { return rgba(0.0f, 0.0f, 0.0f, 1.0f); }
colorinfo_t color_red() { return rgba(1.0f, 0.0f, 0.0f, 1.0f); }
colorinfo_t color_green() { return rgba(0.0f, 1.0f, 0.0f, 1.0f); }
colorinfo_t color_blue() { return rgba(0.0f, 0.0f, 1.0f, 1.0f); }
colorinfo_t color_yellow() { return rgba(1.0f, 1.0f, 0.0f, 1.0f); }
colorinfo_t color_cyan() { return rgba(0.0f, 1.0f, 1.0f, 1.0f); }
colorinfo_t color_magenta() { return rgba(1.0f, 0.0f, 1.0f, 1.0f); }
colorinfo_t color_orange() { return rgba(1.0f, 0.5f, 0.0f, 1.0f); }

/* Packed-color variants (need packcolor/unpackcolor support). */
color_t color_pack_hsv(double h, double s, double v, double alpha) {
    return packcolor(color_hsv(h, s, v, alpha));
}

color_t color_with_alpha_packed(color_t color, double alpha) {
    colorinfo_t c = unpackcolor(color);
    c.alpha = (float)color__clamp01(alpha);
    return packcolor(c);
}

color_t color_lerp_packed(color_t a, color_t b, double t) {
    colorinfo_t ca = unpackcolor(a);
    colorinfo_t cb = unpackcolor(b);
    return packcolor(color_lerp(ca, cb, t));
}

#endif