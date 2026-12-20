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

#endif