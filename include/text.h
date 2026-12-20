/*
text.h : Presentation-level text helpers on top of format.h and print().

All functions are output-only or return values; none keeps hidden state or
needs a memory block. Formatting functions write directly through print() on
every target version. On v150+ individual characters use printchar(); below
v150 a compact table covers digits, common punctuation and the letters used
by the numeric formatters.

Native string_t values are immutable. Runtime concatenation goes through a
caller-owned char[] buffer (format.h / string.h) or, on v150+, a message board
view via text_concat_message().
*/

#ifndef _MINDC_TEXT_H
#define _MINDC_TEXT_H

#include "mindc_min.h"
#include "format.h"
#include "string.h"

/* Print one character. v150+ handles every code point; older targets have a
   fixed ASCII table used by this module. */
void text_print_char(char c) {
#if __MINDC_TARGET_VERSION__ >= 150
    printchar(c);
#else
    if (c >= '0' && c <= '9') {
        print((int)(c - '0'));
    } else {
        switch (c) {
            case ' ': print(" "); break;
            case '-': print("-"); break;
            case '+': print("+"); break;
            case '.': print("."); break;
            case ',': print(","); break;
            case ':': print(":"); break;
            case ';': print(";"); break;
            case '/': print("/"); break;
            case '_': print("_"); break;
            case '%': print("%"); break;
            case '(': print("("); break;
            case ')': print(")"); break;
            case '[': print("["); break;
            case ']': print("]"); break;
            case '=': print("="); break;
            case '#': print("#"); break;
            case 'a': print("a"); break;
            case 'b': print("b"); break;
            case 'c': print("c"); break;
            case 'd': print("d"); break;
            case 'e': print("e"); break;
            case 'f': print("f"); break;
            case 'i': print("i"); break;
            case 'n': print("n"); break;
            case 'A': print("A"); break;
            case 'B': print("B"); break;
            case 'C': print("C"); break;
            case 'D': print("D"); break;
            case 'E': print("E"); break;
            case 'F': print("F"); break;
            case 'I': print("I"); break;
            case 'N': print("N"); break;
            default: print("?"); break;
        }
    }
#endif
}

/*
Print a fixed-point number with the requested decimals. decimals is clamped to
[0, 9], matching fmt_to_chars(); rounding is half away from zero. Non-finite
values print as nan/inf/-inf.
*/
void text_print_fixed(double value, int decimals) {
    if (decimals < 0) decimals = 0;
    if (decimals > 9) decimals = 9;
    if (fmt__is_nan(value)) {
        text_print_char('n');
        text_print_char('a');
        text_print_char('n');
        return;
    }
    if (fmt__is_pos_inf(value)) {
        text_print_char('i');
        text_print_char('n');
        text_print_char('f');
        return;
    }
    if (fmt__is_neg_inf(value)) {
        text_print_char('-');
        text_print_char('i');
        text_print_char('n');
        text_print_char('f');
        return;
    }

    double v = value;
    if (v < 0.0) {
        text_print_char('-');
        v = -v;
    }

    double scale = 1.0;
    for (int i = 0; i < decimals; i++) scale *= 10.0;
    double scaled = floor(v * scale + 0.5);
    double integer_part = floor(scaled / scale);
    double fraction_part = scaled - integer_part * scale;

    double divisor = 1.0;
    while (integer_part >= divisor * 10.0 && divisor < 1.0e18) divisor *= 10.0;
    while (divisor >= 1.0) {
        int digit = (int)floor(integer_part / divisor);
        if (digit < 0) digit = 0;
        if (digit > 9) digit = 9;
        text_print_char((char)('0' + digit));
        integer_part = integer_part - (double)digit * divisor;
        divisor /= 10.0;
    }

    if (decimals > 0) {
        text_print_char('.');
        double frac_div = 1.0;
        for (int i = 1; i < decimals; i++) frac_div *= 10.0;
        while (frac_div >= 1.0) {
            int digit = (int)floor(fraction_part / frac_div);
            if (digit < 0) digit = 0;
            if (digit > 9) digit = 9;
            text_print_char((char)('0' + digit));
            fraction_part = fraction_part - (double)digit * frac_div;
            frac_div /= 10.0;
        }
    }
}

void text_print_int(long value) {
    text_print_fixed((double)value, 0);
}

/* Print a number padded on the left to at least `width` characters. */
void text_print_pad_left(double value, int decimals, int width, char pad) {
    int remaining = width - fmt_fixed_len(value, decimals);
    while (remaining > 0) {
        text_print_char(pad);
        remaining--;
    }
    text_print_fixed(value, decimals);
}

/* Compatibility 3-argument form: prints the value rounded to an integer. */
void text_print_pad_left(double value, int width, char pad) {
    text_print_pad_left(value, 0, width, pad);
}

/* Print seconds as MM:SS (minutes at least two digits, seconds two digits). */
void text_print_time(long seconds) {
    if (seconds < 0) {
        text_print_char('-');
        seconds = -seconds;
    }
    long minutes = seconds / 60;
    long secs = seconds % 60;
    text_print_pad_left((double)minutes, 0, 2, '0');
    text_print_char(':');
    text_print_pad_left((double)secs, 0, 2, '0');
}

void text_print_hex_upper(unsigned long value, int digits) {
    if (digits < 1) digits = 1;
    double v = (double)value;
    if (v != v) {
        text_print_char('n');
        text_print_char('a');
        text_print_char('n');
        return;
    }
    if (v < 0.0) {
        text_print_char('-');
        v = -v;
    }
    int needed = 1;
    double scan_divisor = 1.0;
    while (v >= scan_divisor * 16.0 && scan_divisor < 1.0e18) {
        needed++;
        scan_divisor *= 16.0;
    }
    int width = digits > needed ? digits : needed;
    double divisor = 1.0;
    for (int i = 1; i < width; i++) divisor *= 16.0;
    while (divisor >= 1.0) {
        int digit = (int)floor(v / divisor);
        if (digit < 0) digit = 0;
        if (digit > 15) digit = 15;
        if (digit < 10) text_print_char((char)('0' + digit));
        else text_print_char((char)('A' + (digit - 10)));
        v = v - (double)digit * divisor;
        divisor /= 16.0;
    }
}

void text_print_hex(unsigned long value, int digits) {
    if (digits < 1) digits = 1;
    double v = (double)value;
    if (v != v) {
        text_print_char('n');
        text_print_char('a');
        text_print_char('n');
        return;
    }
    if (v < 0.0) {
        text_print_char('-');
        v = -v;
    }
    int needed = 1;
    double scan_divisor = 1.0;
    while (v >= scan_divisor * 16.0 && scan_divisor < 1.0e18) {
        needed++;
        scan_divisor *= 16.0;
    }
    int width = digits > needed ? digits : needed;
    double divisor = 1.0;
    for (int i = 1; i < width; i++) divisor *= 16.0;
    while (divisor >= 1.0) {
        int digit = (int)floor(v / divisor);
        if (digit < 0) digit = 0;
        if (digit > 15) digit = 15;
        if (digit < 10) text_print_char((char)('0' + digit));
        else text_print_char((char)('a' + (digit - 10)));
        v = v - (double)digit * divisor;
        divisor /= 16.0;
    }
}

void text_print_percent(double ratio, int decimals) {
    text_print_fixed(ratio * 100.0, decimals);
    text_print_char('%');
}

/* Print `key: value` using the built-in number formatting for value. */
void text_print_kv(string_t key, double value) {
    print(key);
    print(": ");
    print(value);
}

void text_print_kv_fixed(string_t key, double value, int decimals) {
    print(key);
    print(": ");
    text_print_fixed(value, decimals);
}

/* Format-to-char wrapper kept under the text_ naming family. */
int text_format_to_chars(char dst[], int cap, double value, int decimals) {
    return fmt_to_chars(dst, cap, value, decimals);
}

#if __MINDC_TARGET_VERSION__ >= 150
/* v150+: message-board view wrappers around string.h. */
string_view text_concat_message(device msg, string_t a, string_t b) {
    return concat_to_message(msg, a, b);
}

void text_print_view(string_view view) {
    sv_print(view);
}

int text_view_len(string_view view) {
    return sv_len(view);
}
#endif

#endif
