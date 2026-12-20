/*
display.h : Fixed-literal draw primitives and small display helpers.

Every action string passed to the compiler builtin draw() is a fixed literal,
so these wrappers stay type-safe and work on all supported target versions.
Callers still own buffering and drawflush(): draw commands accumulate in the
256-command graphics buffer until display_flush(display).

Colors passed as raw components use the Mindustry draw action range 0..255.
colorinfo_t (from mcolor.h) uses the normalized 0..1 range of packcolor;
color_t is the packed double value produced by packcolor.
*/

#ifndef _MINDC_DISPLAY_H
#define _MINDC_DISPLAY_H

#include "mindc_min.h"
#include "mcolor.h"

/* Alignment constants for display_text()/display_print_buffer(). */
#define DISPLAY_ALIGN_BOTTOM_LEFT 0
#define DISPLAY_ALIGN_BOTTOM_RIGHT 1
#define DISPLAY_ALIGN_TOP_LEFT 2
#define DISPLAY_ALIGN_TOP_RIGHT 3

void display_clear(double r, double g, double b) {
    draw("clear", r, g, b);
}

/* Raw RGBA components in the draw instruction's 0..255 range. */
void display_color(double r, double g, double b, double a) {
    draw("color", r, g, b, a);
}

/* colorinfo_t components are normalized 0..1, like packcolor inputs. */
void display_color_info(colorinfo_t c) {
    draw("color", (double)c.r * 255.0, (double)c.g * 255.0,
         (double)c.b * 255.0, (double)c.alpha * 255.0);
}

void display_stroke(double width) {
    draw("stroke", width);
}

void display_line(double x1, double y1, double x2, double y2) {
    draw("line", x1, y1, x2, y2);
}

void display_rect(double x, double y, double w, double h) {
    draw("rect", x, y, w, h);
}

void display_line_rect(double x, double y, double w, double h) {
    draw("lineRect", x, y, w, h);
}

void display_poly(double x, double y, double sides, double radius, double rotation) {
    draw("poly", x, y, sides, radius, rotation);
}

void display_line_poly(double x, double y, double sides, double radius, double rotation) {
    draw("linePoly", x, y, sides, radius, rotation);
}

void display_triangle(double x1, double y1, double x2, double y2, double x3, double y3) {
    draw("triangle", x1, y1, x2, y2, x3, y3);
}

void display_image(double x, double y, content_t image, double size, double rotation) {
    draw("image", x, y, image, size, rotation);
}

void display_translate(double x, double y) {
    draw("translate", x, y);
}

void display_scale(double sx, double sy) {
    draw("scale", sx, sy);
}

void display_rotate(double degrees) {
    draw("rotate", degrees);
}

/* Flips are implemented with a negative draw scale on the chosen axis. */
void display_flip_x() {
    draw("scale", -1.0, 1.0);
}

void display_flip_y() {
    draw("scale", 1.0, -1.0);
}

void display_flip(bool x, bool y) {
    draw("scale", x ? -1.0 : 1.0, y ? -1.0 : 1.0);
}

void display_reset() {
    draw("reset");
}

void display_flush(device display) {
    drawflush(display);
}

/*
Unpack a packed color_t into normalized RGBA components. The asm helper is
kept non-inlined because asm ${...} operands are resolved in the helper's
scope; this is a function-specific pragma, not a translation-unit pragma.
*/
struct display_rgba {
    double r;
    double g;
    double b;
    double a;
};

#pragma noinline(display__unpack_color, display__pack_color)
struct display_rgba display__unpack_color(color_t value) {
    double r;
    double g;
    double b;
    double a;
    asm("unpackcolor ${r} ${g} ${b} ${a} ${value}");
    struct display_rgba out;
    out.r = r;
    out.g = g;
    out.b = b;
    out.a = a;
    return out;
}

/* Pack normalized 0..1 RGBA components into a color_t. */
color_t display__pack_color(double r, double g, double b, double a) {
    asm("packcolor __return ${r} ${g} ${b} ${a}");
}

color_t display_pack_color(double r, double g, double b, double a) {
    return display__pack_color(r, g, b, a);
}

void display_color_packed(color_t color) {
    struct display_rgba c = display__unpack_color(color);
    draw("color", c.r * 255.0, c.g * 255.0, c.b * 255.0, c.a * 255.0);
}

/*
Bar with a background and a proportional foreground fill. frac is clamped to
[0, 1]. The packed color_t overload and the colorinfo_t overload both unpack
normalized colors; display_bar_raw takes the draw instruction's 0..255 RGBA.
*/
void display_bar_raw(double x, double y, double w, double h, double frac,
                     double bg_r, double bg_g, double bg_b, double bg_a,
                     double fg_r, double fg_g, double fg_b, double fg_a) {
    if (frac < 0.0) frac = 0.0;
    if (frac > 1.0) frac = 1.0;
    draw("color", bg_r, bg_g, bg_b, bg_a);
    draw("rect", x, y, w, h);
    if (frac > 0.0) {
        draw("color", fg_r, fg_g, fg_b, fg_a);
        draw("rect", x, y, w * frac, h);
    }
}

void display_bar(double x, double y, double w, double h, double frac,
                 colorinfo_t bg, colorinfo_t fg) {
    display_bar_raw(x, y, w, h, frac,
                    (double)bg.r * 255.0, (double)bg.g * 255.0,
                    (double)bg.b * 255.0, (double)bg.alpha * 255.0,
                    (double)fg.r * 255.0, (double)fg.g * 255.0,
                    (double)fg.b * 255.0, (double)fg.alpha * 255.0);
}

void display_bar(double x, double y, double w, double h, double frac,
                 color_t bg, color_t fg) {
    struct display_rgba b = display__unpack_color(bg);
    struct display_rgba f = display__unpack_color(fg);
    display_bar_raw(x, y, w, h, frac,
                    b.r * 255.0, b.g * 255.0, b.b * 255.0, b.a * 255.0,
                    f.r * 255.0, f.g * 255.0, f.b * 255.0, f.a * 255.0);
}

#if __MINDC_TARGET_VERSION__ >= 150
/*
Draw text at (x, y) with alignment `align`. Mindustry v150+ draws the
processor's print text buffer; this wrapper prints `text` first, then emits
draw print, which consumes and clears the text buffer. Use
display_print_buffer() to render text already placed in the buffer by print().
*/
void display_text(double x, double y, string_t text, int align) {
    print(text);
    draw("print", x, y, align);
}

void display_print_buffer(double x, double y, int align) {
    draw("print", x, y, align);
}
#endif

/* Display dimensions from @displayWidth/@displayHeight (80 or 176). */
int display_width(device display) {
    if (stricteq(display, null)) return 0;
    return (int)sensor(display, @displayWidth);
}

int display_height(device display) {
    if (stricteq(display, null)) return 0;
    return (int)sensor(display, @displayHeight);
}

/* Square display edge length (80 for small displays, 176 for large). */
int display_size(device display) {
    return display_width(display);
}

/* Short aliases matching the fixed-literal wrapper names in the plan. */
void draw_clear(double r, double g, double b) {
    display_clear(r, g, b);
}

void draw_color(double r, double g, double b, double a) {
    display_color(r, g, b, a);
}

void draw_stroke(double width) {
    display_stroke(width);
}

void draw_rect(double x, double y, double w, double h) {
    display_rect(x, y, w, h);
}

void draw_line_rect(double x, double y, double w, double h) {
    display_line_rect(x, y, w, h);
}

void draw_line(double x1, double y1, double x2, double y2) {
    display_line(x1, y1, x2, y2);
}

void draw_poly(double x, double y, double sides, double radius, double rotation) {
    display_poly(x, y, sides, radius, rotation);
}

void draw_line_poly(double x, double y, double sides, double radius, double rotation) {
    display_line_poly(x, y, sides, radius, rotation);
}

void draw_triangle(double x1, double y1, double x2, double y2, double x3, double y3) {
    display_triangle(x1, y1, x2, y2, x3, y3);
}

void draw_image(double x, double y, content_t image, double size, double rotation) {
    display_image(x, y, image, size, rotation);
}

void draw_translate(double x, double y) {
    display_translate(x, y);
}

void draw_scale(double sx, double sy) {
    display_scale(sx, sy);
}

void draw_rotate(double degrees) {
    display_rotate(degrees);
}

void draw_reset() {
    display_reset();
}

#if __MINDC_TARGET_VERSION__ >= 150
void draw_text(double x, double y, string_t text, int align) {
    display_text(x, y, text, align);
}
#endif

void draw_bar(double x, double y, double w, double h, double frac,
              colorinfo_t bg, colorinfo_t fg) {
    display_bar(x, y, w, h, frac, bg, fg);
}

void draw_bar(double x, double y, double w, double h, double frac,
              color_t bg, color_t fg) {
    display_bar(x, y, w, h, frac, bg, fg);
}

#endif
