/*
ui.h : Lightweight value-style UI state and drawing helpers.

The module owns no hidden UI state: list selection/pagination is a small
value struct, input is read from linked switches/buttons (consuming their
pressed state), and drawing emits into the normal draw buffer. Callers are
responsible for display_flush() and for the 256-command draw buffer limit.

Text drawing and string_view lists require v150+ (printchar + draw print).
List state, navigation and graph drawing work on every target version.
*/

#ifndef _MINDC_UI_H
#define _MINDC_UI_H

#include "mindc_min.h"
#include "display.h"
#include "button.h"
#include "mcolor.h"

/* List navigation result codes. */
#define UI_LIST_NONE 0
#define UI_LIST_UP 1
#define UI_LIST_DOWN 2
#define UI_LIST_CONFIRM 3

struct ui_list {
    int selected;
    int top;
    int page_size;
};

struct ui_list ui_list_init(int page_size) {
    struct ui_list s;
    if (page_size < 1) page_size = 1;
    s.selected = 0;
    s.top = 0;
    s.page_size = page_size;
    return s;
}

/* Clamp selection/window to `count` items. */
struct ui_list ui_list_clamp(struct ui_list s, int count) {
    if (s.page_size < 1) s.page_size = 1;
    if (count <= 0) {
        s.selected = 0;
        s.top = 0;
        return s;
    }
    if (s.selected < 0) s.selected = 0;
    if (s.selected >= count) s.selected = count - 1;
    if (s.top < 0) s.top = 0;
    if (s.selected < s.top) s.top = s.selected;
    if (s.selected >= s.top + s.page_size) {
        s.top = s.selected - s.page_size + 1;
    }
    int max_top = count - s.page_size;
    if (max_top < 0) max_top = 0;
    if (s.top > max_top) s.top = max_top;
    return s;
}

struct ui_list ui_list_select(struct ui_list s, int index, int count) {
    s.selected = index;
    return ui_list_clamp(s, count);
}

struct ui_list ui_list_move(struct ui_list s, int delta, int count) {
    if (count <= 0) return ui_list_clamp(s, count);
    s.selected = s.selected + delta;
    return ui_list_clamp(s, count);
}

struct ui_list ui_list_page(struct ui_list s, int pages, int count) {
    if (s.page_size < 1) s.page_size = 1;
    if (count <= 0) return ui_list_clamp(s, count);
    s.selected = s.selected + pages * s.page_size;
    return ui_list_clamp(s, count);
}

struct ui_list_input_result {
    struct ui_list state;
    int action;
};

bool ui__consume_button(device d) {
    if (stricteq(d, null)) return false;
    return hasPressedDev(d, true);
}

/*
Sample the three switches once, resetting each after reading, and update the
list. `ok` reports UI_LIST_CONFIRM without changing selection. The caller can
inspect result.state.selected for the confirmed item.
*/
struct ui_list_input_result ui_list_input(struct ui_list s, device up,
                                          device down, device ok, int count) {
    bool pressed_up = ui__consume_button(up);
    bool pressed_down = ui__consume_button(down);
    bool pressed_ok = ui__consume_button(ok);
    struct ui_list_input_result out;
    out.action = UI_LIST_NONE;
    if (pressed_up) {
        s = ui_list_move(s, -1, count);
        out.action = UI_LIST_UP;
    } else if (pressed_down) {
        s = ui_list_move(s, 1, count);
        out.action = UI_LIST_DOWN;
    } else if (pressed_ok) {
        s = ui_list_clamp(s, count);
        out.action = UI_LIST_CONFIRM;
    } else {
        s = ui_list_clamp(s, count);
    }
    out.state = s;
    return out;
}

struct ui_style {
    colorinfo_t bg;
    colorinfo_t fg;
    colorinfo_t selected_bg;
    colorinfo_t selected_fg;
};

struct ui_style ui_style_make(colorinfo_t bg, colorinfo_t fg,
                              colorinfo_t selected_bg, colorinfo_t selected_fg) {
    struct ui_style style;
    style.bg = bg;
    style.fg = fg;
    style.selected_bg = selected_bg;
    style.selected_fg = selected_fg;
    return style;
}

struct ui_style ui_style_default() {
    return ui_style_make(rgba(0.08f, 0.09f, 0.12f, 1.0f),
                         rgba(0.9f, 0.92f, 0.95f, 1.0f),
                         rgba(0.16f, 0.38f, 0.75f, 1.0f),
                         rgba(1.0f, 0.93f, 0.55f, 1.0f));
}

#if __MINDC_TARGET_VERSION__ >= 150
#include "string.h"

/*
Draw the visible rows of `items` as a list at (x, y), each row `row_h` high.
Uses string_view views so encoded/native strings or message-board views can
be shown without copying. Each visible row emits a background color+rect, a
foreground color, and draw print (4 draw commands per row). The caller still
owns display_flush() and the 256-command draw buffer limit.
*/
void ui_list_draw(device display, double x, double y, double w, double row_h,
                  struct ui_list s, const string_view items[], struct ui_style style) {
    int count = lenof(items);
    s = ui_list_clamp(s, count);
    for (int row = 0; row < s.page_size; row++) {
        int index = s.top + row;
        if (index >= count) break;
        bool is_selected = index == s.selected;
        colorinfo_t row_bg = is_selected ? style.selected_bg : style.bg;
        colorinfo_t row_fg = is_selected ? style.selected_fg : style.fg;
        double top = y + (double)row * row_h;
        display_color_info(row_bg);
        display_rect(x, top, w, row_h - 1.0);
        display_color_info(row_fg);
        sv_print(items[index]);
        display_print_buffer(x + 4.0, top + row_h * 0.25, DISPLAY_ALIGN_BOTTOM_LEFT);
    }
}

/*
Update list state in place through a byname pointer (v150+). Returns the
action constant (UI_LIST_NONE/UP/DOWN/CONFIRM).
*/
int ui_list_input_inplace(struct ui_list *byname s, device up, device down,
                          device ok, int count) {
    struct ui_list_input_result r = ui_list_input(*s, up, down, ok, count);
    *s = r.state;
    return r.action;
}
#endif

/*
Draw a line graph of normalized values in [0, 1] scaled to the rectangle.
High values are at the top (smaller y). At least two values are needed to
emit a line; out-of-range values are clamped. Uses the current draw color.
*/
void ui_graph_draw(double x, double y, double w, double h, const double values[]) {
    int count = lenof(values);
    if (count < 2) return;
    double previous_x = x;
    double value0 = values[0];
    if (value0 < 0.0) value0 = 0.0;
    if (value0 > 1.0) value0 = 1.0;
    double previous_y = y + (1.0 - value0) * h;
    for (int i = 1; i < count; i++) {
        double value = values[i];
        if (value < 0.0) value = 0.0;
        if (value > 1.0) value = 1.0;
        double cx = x + w * (double)i / (double)(count - 1);
        double cy = y + (1.0 - value) * h;
        display_line(previous_x, previous_y, cx, cy);
        previous_x = cx;
        previous_y = cy;
    }
}

/*
Line graph for arbitrary values mapped linearly from [min_value, max_value].
A zero range maps every value to the middle of the graph.
*/
void ui_graph_draw_range(double x, double y, double w, double h,
                         const double values[], double min_value, double max_value) {
    int count = lenof(values);
    if (count < 2) return;
    double range = max_value - min_value;
    double previous_x = x;
    double t0;
    if (range == 0.0) t0 = 0.5;
    else {
        t0 = (values[0] - min_value) / range;
        if (t0 < 0.0) t0 = 0.0;
        if (t0 > 1.0) t0 = 1.0;
    }
    double previous_y = y + (1.0 - t0) * h;
    for (int i = 1; i < count; i++) {
        double t;
        if (range == 0.0) t = 0.5;
        else {
            t = (values[i] - min_value) / range;
            if (t < 0.0) t = 0.0;
            if (t > 1.0) t = 1.0;
        }
        double cx = x + w * (double)i / (double)(count - 1);
        double cy = y + (1.0 - t) * h;
        display_line(previous_x, previous_y, cx, cy);
        previous_x = cx;
        previous_y = cy;
    }
}

#endif
