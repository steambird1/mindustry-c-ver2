/*
pid.h : Value-style PID controller state and step function.

State is a flat value struct; the caller writes the updated struct back:

    struct pid p = pid_new(1.0, 0.1, 0.01, -100.0, 100.0);
    p = pid_step(p, target - actual, dt_seconds);
    double output = p.out;

No pointer parameters, memory blocks, globals, or pointer pragmas are needed.
*/

#ifndef _MINDC_PID_H
#define _MINDC_PID_H

#include "mindc_min.h"

struct pid {
    double kp;
    double ki;
    double kd;
    double integral;
    double prev_error;
    double out_min;
    double out_max;
    double out;
};

struct pid pid_new(double kp, double ki, double kd, double out_min, double out_max) {
    struct pid p;
    if (out_min > out_max) {
        double tmp = out_min;
        out_min = out_max;
        out_max = tmp;
    }
    p.kp = kp;
    p.ki = ki;
    p.kd = kd;
    p.integral = 0.0;
    p.prev_error = 0.0;
    p.out_min = out_min;
    p.out_max = out_max;
    p.out = 0.0;
    return p;
}

struct pid pid_reset(struct pid p) {
    p.integral = 0.0;
    p.prev_error = 0.0;
    p.out = 0.0;
    return p;
}

/*
Advance one step using the error `target - measured` and dt in seconds.
Output is clamped to [out_min, out_max]. Integral accumulation is skipped
while the unclamped output saturates in the same direction as the error
(conditional integration anti-windup). A non-positive dt performs no integral
or derivative update.
*/
struct pid pid_step(struct pid p, double error, double dt) {
    double derivative = 0.0;
    if (dt > 0.0) {
        derivative = (error - p.prev_error) / dt;
        double next_integral = p.integral + error * dt;
        double p_term = p.kp * error;
        double d_term = p.kd * derivative;
        double candidate = p_term + p.ki * next_integral + d_term;
        bool saturating_high = candidate > p.out_max && error > 0.0;
        bool saturating_low = candidate < p.out_min && error < 0.0;
        if (!saturating_high && !saturating_low) {
            p.integral = next_integral;
        }
        p.out = p_term + p.ki * p.integral + d_term;
    } else {
        p.out = p.kp * error + p.ki * p.integral;
    }
    p.prev_error = error;
    if (p.out > p.out_max) p.out = p.out_max;
    if (p.out < p.out_min) p.out = p.out_min;
    return p;
}

#endif
