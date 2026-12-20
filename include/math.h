/*
math.h : Basic math support.

Mindustry provides the common `op` instructions. The functions below are only
the ones that are not already compiler builtins.

All angles in this header use degrees, matching Mindustry's sin/cos/tan and
angle opcodes. Every function is pure numeric code: no memory blocks, no
hidden state, and no target-version dependency.
*/
#ifndef _MATH_H
#define _MATH_H

#include <float.h>

#define M_E 2.71828182845904523536
#define M_LOG2E 1.44269504088896340736
#define M_LOG10E 0.434294481903251827651
#define M_LN2 0.693147180559945309417
#define M_LN10 2.30258509299404568402
#define M_PI 3.14159265358979323846
#define M_PI_2 1.57079632679489661923
#define M_PI_4 0.785398163397448309616
#define M_1_PI 0.318309886183790671538
#define M_2_PI 0.636619772367581343076
#define M_SQRT2 1.41421356237309504880
#define M_SQRT1_2 0.707106781186547524401

#define fabs(x) abs(x)
#define fmin(a, b) ((a) < (b) ? (a) : (b))
#define fmax(a, b) ((a) > (b) ? (a) : (b))
#define round(x) ((x) < 0 ? ceil((x) - 0.5) : floor((x) + 0.5))
double __mc_trunc(double x) { return x < 0 ? ceil(x) : floor(x); }
#define trunc(x) ((x) < 0 ? ceil(x) : floor(x))
inline double fmod(double x, double y) { return x - __mc_trunc(x / y) * y; }

#pragma noinline(log)
double log(double x) { asm("op log __return ${x}"); }
inline double exp(double x) { return pow(M_E, x); }
inline double log10(double x) { return log(x) / M_LN10; }

inline int isnan(double x) { return x != x; }
inline int isinf(double x) { return x == x && (x > DBL_MAX || x < -DBL_MAX); }
inline int isfinite(double x) { return x == x && x <= DBL_MAX && x >= -DBL_MAX; }

double distance(double x1, double y1, double x2, double y2) {
    return sqrt(pow(x2-x1,2)+pow(y2-y1,2));
}

/*
Geometric and control-oriented helpers. The `math_` prefix keeps these out of
the namespace of user functions and preserves the C compatibility names above.
*/

/* Squared Euclidean distance; avoids the square root for threshold tests. */
double math_dist2(double x1, double y1, double x2, double y2) {
    double dx = x2 - x1;
    double dy = y2 - y1;
    return dx * dx + dy * dy;
}

/*
asm ${...} operands resolve in the helper's own scope, so the tiny raw
helpers are kept non-inlined (a function-specific pragma, not a translation
unit pragma). The public wrappers below stay inlinable.
*/
#pragma noinline(math__len_raw, math__angle_raw)
double math__len_raw(double x, double y) {
    asm("op len __return ${x} ${y}");
}

double math__angle_raw(double dx, double dy) {
    asm("op angle __return ${dx} ${dy}");
}

/* Vector length via the built-in `op len` instruction. */
double math_len(double x, double y) {
    return math__len_raw(x, y);
}

/* Angle in degrees from (x1, y1) to (x2, y2) via the built-in `op angle`. */
double math_angle_to(double x1, double y1, double x2, double y2) {
    return math__angle_raw(x2 - x1, y2 - y1);
}

double math_clamp(double v, double lo, double hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

double math_lerp(double a, double b, double t) {
    return a + (b - a) * t;
}

/*
Hermite smoothstep between edge0 and edge1, using the standard
3t^2 - 2t^3 curve. A zero-width interval returns 0 before edge0 and 1 at or
after it.
*/
double math_smoothstep(double edge0, double edge1, double x) {
    if (edge1 == edge0) return x < edge0 ? 0.0 : 1.0;
    double t = (x - edge0) / (edge1 - edge0);
    t = math_clamp(t, 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
}

/* Wrap degrees into [0, 360). */
double math_wrap_360(double deg) {
    double r = deg % 360.0;
    if (r < 0.0) r += 360.0;
    return r;
}

/* Wrap degrees into [-180, 180). */
double math_wrap_angle(double deg) {
    double r = math_wrap_360(deg);
    if (r >= 180.0) r -= 360.0;
    return r;
}

double math_deg_to_rad(double degrees) {
    return degrees * 0.017453292519943295769236907684886;
}

double math_rad_to_deg(double radians) {
    return radians * 57.295779513082320876798154814105;
}

/* Short conversion aliases matching the original library sketch. */
double deg_to_rad(double degrees) {
    return math_deg_to_rad(degrees);
}

double rad_to_deg(double radians) {
    return math_rad_to_deg(radians);
}

/*
Uniform random value in [lo, hi) via the built-in rand(). Reversed bounds are
swapped; equal bounds return that value without consuming randomness.
*/
double math_rand_range(double lo, double hi) {
    if (hi < lo) {
        double tmp = lo;
        lo = hi;
        hi = tmp;
    }
    if (hi == lo) return lo;
    return lo + rand(hi - lo);
}

/* Two-dimensional vector value type; stays in registers. */
struct math_vec2 {
    double x;
    double y;
};
typedef struct math_vec2 vec2;

struct math_vec2 math_vec2_make(double x, double y) {
    struct math_vec2 v;
    v.x = x;
    v.y = y;
    return v;
}

struct math_vec2 math_vec2_add(struct math_vec2 a, struct math_vec2 b) {
    return math_vec2_make(a.x + b.x, a.y + b.y);
}

struct math_vec2 math_vec2_sub(struct math_vec2 a, struct math_vec2 b) {
    return math_vec2_make(a.x - b.x, a.y - b.y);
}

double math_vec2_dot(struct math_vec2 a, struct math_vec2 b) {
    return a.x * b.x + a.y * b.y;
}

double math_vec2_len(struct math_vec2 v) {
    return math_len(v.x, v.y);
}

double math_vec2_dist(struct math_vec2 a, struct math_vec2 b) {
    return math_len(b.x - a.x, b.y - a.y);
}

#endif
