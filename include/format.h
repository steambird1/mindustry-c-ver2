/*
format.h : Number-to-character-buffer formatting helpers.

These helpers write into a caller-owned writable char buffer and do not use
the print buffer, messages, memory blocks, or hidden state. They accept an
open char handle (ordinary memory, register/embedded arrays and slices) plus
an explicit capacity; at most cap cells are touched and the result is always
NUL-terminated when cap > 0.

The return value follows the snprintf convention: the number of characters
that would be needed excluding the trailing NUL. If the result is >= cap the
output was truncated to cap - 1 characters. A cap <= 0 writes nothing.

All numbers are Mindustry cells (IEEE doubles). Decimal formatting is rounded
to the requested number of places; non-finite values are written as `nan`,
`inf` or `-inf`. Decimals are clamped to [0, 9], the range where a scaled
53-bit integer remains exact. No target-version-specific instructions are
used, so this header works on every target version.
*/

#ifndef _MINDC_FORMAT_H
#define _MINDC_FORMAT_H

#include "mindc_min.h"

/* Internal one-character emitter: returns the new logical position. */
int fmt__emit(char dst[], int cap, int pos, int ch) {
    if (pos >= 0 && pos < cap - 1) dst[pos] = ch;
    return pos + 1;
}

void fmt__terminate(char dst[], int cap, int needed) {
    if (cap <= 0) return;
    int index = needed;
    if (index > cap - 1) index = cap - 1;
    dst[index] = 0;
}

bool fmt__is_nan(double value) {
    return value != value;
}

bool fmt__is_pos_inf(double value) {
    return value > 1.7976931348623157e308;
}

bool fmt__is_neg_inf(double value) {
    return value < -1.7976931348623157e308;
}

int fmt__emit_nan_inf(char dst[], int cap, double value) {
    int pos = 0;
    if (fmt__is_nan(value)) {
        pos = fmt__emit(dst, cap, pos, 'n');
        pos = fmt__emit(dst, cap, pos, 'a');
        pos = fmt__emit(dst, cap, pos, 'n');
    } else if (fmt__is_neg_inf(value)) {
        pos = fmt__emit(dst, cap, pos, '-');
        pos = fmt__emit(dst, cap, pos, 'i');
        pos = fmt__emit(dst, cap, pos, 'n');
        pos = fmt__emit(dst, cap, pos, 'f');
    } else {
        pos = fmt__emit(dst, cap, pos, 'i');
        pos = fmt__emit(dst, cap, pos, 'n');
        pos = fmt__emit(dst, cap, pos, 'f');
    }
    fmt__terminate(dst, cap, pos);
    return pos;
}

/* Number of decimal digits in a non-negative integer value (at least 1). */
int fmt__uint_digits(double value) {
    int digits = 1;
    double divisor = 10.0;
    while (value >= divisor) {
        digits++;
        divisor *= 10.0;
    }
    return digits;
}

/*
Format an unsigned decimal integer. Negative inputs are treated as 0; use
fmt_int_to_chars() when negative values are possible.
*/
int fmt_uint_to_chars(char dst[], int cap, unsigned long value) {
    if (cap < 0) cap = 0;
    double v = (double)value;
    if (v < 0.0) v = 0.0;
    if (v != v || v > 1.7976931348623157e308) {
        return fmt__emit_nan_inf(dst, cap, v);
    }
    double divisor = 1.0;
    while (v >= divisor * 10.0 && divisor < 1.0e18) divisor *= 10.0;
    int pos = 0;
    while (divisor >= 1.0) {
        int digit = (int)floor(v / divisor);
        if (digit < 0) digit = 0;
        if (digit > 9) digit = 9;
        pos = fmt__emit(dst, cap, pos, '0' + digit);
        v = v - (double)digit * divisor;
        divisor /= 10.0;
    }
    fmt__terminate(dst, cap, pos);
    return pos;
}

/* Format a signed decimal integer. */
int fmt_int_to_chars(char dst[], int cap, long value) {
    if (cap < 0) cap = 0;
    double v = (double)value;
    if (v != v || v > 1.7976931348623157e308 || v < -1.7976931348623157e308) {
        return fmt__emit_nan_inf(dst, cap, v);
    }
    int pos = 0;
    if (v < 0.0) {
        pos = fmt__emit(dst, cap, pos, '-');
        v = -v;
    }
    double divisor = 1.0;
    while (v >= divisor * 10.0 && divisor < 1.0e18) divisor *= 10.0;
    while (divisor >= 1.0) {
        int digit = (int)floor(v / divisor);
        if (digit < 0) digit = 0;
        if (digit > 9) digit = 9;
        pos = fmt__emit(dst, cap, pos, '0' + digit);
        v = v - (double)digit * divisor;
        divisor /= 10.0;
    }
    fmt__terminate(dst, cap, pos);
    return pos;
}

/* Length that fmt_int_to_chars() would return. */
int fmt_int_len(long value) {
    double v = (double)value;
    if (v != v) return 3;
    if (v > 1.7976931348623157e308 || v < -1.7976931348623157e308) return v < 0.0 ? 4 : 3;
    int sign = 0;
    if (v < 0.0) {
        sign = 1;
        v = -v;
    }
    return sign + fmt__uint_digits(v);
}

/*
Format a fixed-point value with `decimals` digits after the decimal point.
The value is rounded half away from zero. `decimals` is clamped to [0, 9].
*/
int fmt_to_chars(char dst[], int cap, double value, int decimals) {
    if (cap < 0) cap = 0;
    if (decimals < 0) decimals = 0;
    if (decimals > 9) decimals = 9;
    if (value != value || value > 1.7976931348623157e308 || value < -1.7976931348623157e308) {
        return fmt__emit_nan_inf(dst, cap, value);
    }

    int pos = 0;
    double v = value;
    if (v < 0.0) {
        pos = fmt__emit(dst, cap, pos, '-');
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
        pos = fmt__emit(dst, cap, pos, '0' + digit);
        integer_part = integer_part - (double)digit * divisor;
        divisor /= 10.0;
    }

    if (decimals > 0) {
        pos = fmt__emit(dst, cap, pos, '.');
        double frac_div = 1.0;
        for (int i = 1; i < decimals; i++) frac_div *= 10.0;
        while (frac_div >= 1.0) {
            int digit = (int)floor(fraction_part / frac_div);
            if (digit < 0) digit = 0;
            if (digit > 9) digit = 9;
            pos = fmt__emit(dst, cap, pos, '0' + digit);
            fraction_part = fraction_part - (double)digit * frac_div;
            frac_div /= 10.0;
        }
    }
    fmt__terminate(dst, cap, pos);
    return pos;
}

/* Length that fmt_to_chars() would return. */
int fmt_fixed_len(double value, int decimals) {
    if (decimals < 0) decimals = 0;
    if (decimals > 9) decimals = 9;
    if (value != value) return 3;
    if (value > 1.7976931348623157e308 || value < -1.7976931348623157e308) return value < 0.0 ? 4 : 3;
    int sign = 0;
    if (value < 0.0) {
        sign = 1;
        value = -value;
    }
    double scale = 1.0;
    for (int i = 0; i < decimals; i++) scale *= 10.0;
    double scaled = floor(value * scale + 0.5);
    double integer_part = floor(scaled / scale);
    int len = sign + fmt__uint_digits(integer_part);
    if (decimals > 0) len += 1 + decimals;
    return len;
}

/*
Format a value in hexadecimal. `digits` is the minimum number of digits
(negative/zero means 1); the output is zero-padded to that width. Digits
above 9 are lowercase or uppercase according to `upper`. Negative values are
prefixed with '-' and their magnitude is formatted.
*/
int fmt_hex_to_chars(char dst[], int cap, unsigned long value, int digits, bool upper) {
    if (cap < 0) cap = 0;
    if (digits < 1) digits = 1;
    double v = (double)value;
    int pos = 0;
    if (v != v) return fmt__emit_nan_inf(dst, cap, v);
    if (v < 0.0) {
        pos = fmt__emit(dst, cap, pos, '-');
        v = -v;
    } else if (v > 1.7976931348623157e308) {
        return fmt__emit_nan_inf(dst, cap, v);
    }
    int needed_digits = 1;
    double scan_divisor = 1.0;
    while (v >= scan_divisor * 16.0 && scan_divisor < 1.0e18) {
        needed_digits++;
        scan_divisor *= 16.0;
    }
    int width = digits > needed_digits ? digits : needed_digits;
    double divisor = 1.0;
    for (int i = 1; i < width; i++) divisor *= 16.0;
    while (divisor >= 1.0) {
        int digit = (int)floor(v / divisor);
        if (digit < 0) digit = 0;
        if (digit > 15) digit = 15;
        int code;
        if (digit < 10) code = '0' + digit;
        else if (upper) code = 'A' + (digit - 10);
        else code = 'a' + (digit - 10);
        pos = fmt__emit(dst, cap, pos, code);
        v = v - (double)digit * divisor;
        divisor /= 16.0;
    }
    fmt__terminate(dst, cap, pos);
    return pos;
}

#endif
