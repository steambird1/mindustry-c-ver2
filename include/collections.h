/*
collections.h : Fixed-capacity containers and algorithms over array handles.

Three layers, matching the language's element model:

  1. col_cell_*   erased single-cell operations over `null_t[]` / `const
                  null_t[]`. They move cells without interpreting their value,
                  so they accept numeric arrays, content-id arrays, register
                  device/content/string arrays, encoded tables (read-only) and
                  slices. Multi-cell element arrays are exposed as consecutive
                  cells by the compiler; callers must not use this layer on
                  multi-cell structs expecting element-level semantics.
  2. col_num_*    numeric algorithms over `double[]` / `const double[]`
                  (int[] is accepted by the dialect and truncated on write).
  3. col_ring_* / col_record_* / col_bitset_* : caller-owned state/helpers
                  for ring buffers, flat multi-cell records and bit sets.

Every function takes a one-cell array handle (memory, embedded, lookup,
encoded read-only or slice) and an explicit count where useful. Counts are
clamped to the actual available length; no function allocates memory, uses
hidden globals, recurses, or requires a particular array layout.
*/

#ifndef _MINDC_COLLECTIONS_H
#define _MINDC_COLLECTIONS_H

#include "mindc_min.h"

/* ------------------------------------------------------------------ *
 * 1. Erased single-cell layer
 * ------------------------------------------------------------------ */

void col_cell_copy(null_t dst[], const null_t src[], int n) {
    if (n <= 0) return;
    int nd = lenof(dst);
    int ns = lenof(src);
    if (n > nd) n = nd;
    if (n > ns) n = ns;
    for (int i = 0; i < n; i++) {
        dst[i] = src[i];
    }
}

void col_cell_fill(null_t a[], int n, null_t value) {
    if (n <= 0) return;
    int na = lenof(a);
    if (n > na) n = na;
    for (int i = 0; i < n; i++) {
        a[i] = value;
    }
}

void col_cell_swap(null_t a[], int i, int j) {
    int n = lenof(a);
    if (i < 0 || j < 0 || i >= n || j >= n || i == j) return;
    null_t tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
}

void col_cell_reverse(null_t a[], int n) {
    if (n <= 1) return;
    int na = lenof(a);
    if (n > na) n = na;
    for (int i = 0; i < n / 2; i++) {
        null_t tmp = a[i];
        a[i] = a[n - 1 - i];
        a[n - 1 - i] = tmp;
    }
}

/*
Rotate left: element i receives the old element (i + shift) mod n. Negative
shifts rotate right. Uses three reversals, so it needs no temporary buffer.
*/
void col_cell_rotate(null_t a[], int n, int shift) {
    if (n <= 1) return;
    int na = lenof(a);
    if (n > na) n = na;
    if (n <= 1) return;
    shift = shift % n;
    if (shift < 0) shift += n;
    if (shift == 0) return;

    for (int i = 0; i < shift / 2; i++) {
        int j = shift - 1 - i;
        null_t tmp = a[i];
        a[i] = a[j];
        a[j] = tmp;
    }
    int tail = n - shift;
    for (int i = 0; i < tail / 2; i++) {
        int left = shift + i;
        int right = n - 1 - i;
        null_t tmp = a[left];
        a[left] = a[right];
        a[right] = tmp;
    }
    for (int i = 0; i < n / 2; i++) {
        int j = n - 1 - i;
        null_t tmp = a[i];
        a[i] = a[j];
        a[j] = tmp;
    }
}

/* First index whose cell is strictly identical to `value`, or -1. */
int col_cell_find(const null_t a[], null_t value, int n) {
    if (n <= 0) return -1;
    int na = lenof(a);
    if (n > na) n = na;
    for (int i = 0; i < n; i++) {
        if (stricteq(a[i], value)) return i;
    }
    return -1;
}

/* ------------------------------------------------------------------ *
 * 2. Numeric algorithm layer
 * ------------------------------------------------------------------ */

double col_num_sum(const double a[], int n) {
    if (n <= 0) return 0.0;
    int na = lenof(a);
    if (n > na) n = na;
    double total = 0.0;
    for (int i = 0; i < n; i++) total += a[i];
    return total;
}

double col_num_min(const double a[], int n) {
    int na = lenof(a);
    if (n > na) n = na;
    if (n <= 0) return 0.0;
    double best = a[0];
    for (int i = 1; i < n; i++) {
        if (a[i] < best) best = a[i];
    }
    return best;
}

double col_num_max(const double a[], int n) {
    int na = lenof(a);
    if (n > na) n = na;
    if (n <= 0) return 0.0;
    double best = a[0];
    for (int i = 1; i < n; i++) {
        if (a[i] > best) best = a[i];
    }
    return best;
}

/*
Find the first index equal to `value` using the dialect's numeric comparison
(or an explicit absolute epsilon in col_num_find_eps). Returns -1 if absent.
*/
int col_num_find(const double a[], double value, int n) {
    if (n <= 0) return -1;
    int na = lenof(a);
    if (n > na) n = na;
    for (int i = 0; i < n; i++) {
        if (a[i] == value) return i;
    }
    return -1;
}

int col_num_find_eps(const double a[], double value, int n, double eps) {
    if (n <= 0) return -1;
    if (eps < 0.0) eps = -eps;
    int na = lenof(a);
    if (n > na) n = na;
    for (int i = 0; i < n; i++) {
        double diff = a[i] - value;
        if (diff < 0.0) diff = -diff;
        if (diff <= eps) return i;
    }
    return -1;
}

/* In-place ascending selection sort; iterative and buffer-free. */
void col_num_sort(double a[], int n) {
    if (n <= 1) return;
    int na = lenof(a);
    if (n > na) n = na;
    for (int i = 0; i < n - 1; i++) {
        int smallest = i;
        for (int j = i + 1; j < n; j++) {
            if (a[j] < a[smallest]) smallest = j;
        }
        if (smallest != i) {
            double tmp = a[i];
            a[i] = a[smallest];
            a[smallest] = tmp;
        }
    }
}

/* Binary search in an ascending sorted array; returns an index or -1. */
int col_num_bsearch(const double a[], double key, int n) {
    if (n <= 0) return -1;
    int na = lenof(a);
    if (n > na) n = na;
    int lo = 0;
    int hi = n - 1;
    while (lo <= hi) {
        int mid = (lo + hi) / 2;
        double value = a[mid];
        if (value == key) return mid;
        if (value < key) lo = mid + 1;
        else hi = mid - 1;
    }
    return -1;
}

/* ------------------------------------------------------------------ *
 * 3. Value-style ring buffer over a caller-owned numeric array
 * ------------------------------------------------------------------ */

struct col_ring {
    double data[];
    int head;
    int size;
    int cap;
};

struct col_ring col_ring_bind(double buf[]) {
    struct col_ring r;
    r.data = buf;
    r.head = 0;
    r.size = 0;
    r.cap = lenof(buf);
    return r;
}

struct col_ring col_ring_clear(struct col_ring r) {
    r.head = 0;
    r.size = 0;
    return r;
}

bool col_ring_empty(struct col_ring r) { return r.size <= 0; }
bool col_ring_full(struct col_ring r) { return r.cap > 0 && r.size >= r.cap; }
int col_ring_size(struct col_ring r) { return r.size; }
int col_ring_capacity(struct col_ring r) { return r.cap; }

struct col_ring_push_result {
    struct col_ring state;
    bool ok;
};

/* Push at the back. A full or zero-capacity ring is left unchanged. */
struct col_ring_push_result col_ring_push(struct col_ring r, double value) {
    struct col_ring_push_result out;
    out.state = r;
    out.ok = false;
    if (r.cap <= 0 || r.size >= r.cap) return out;
    int index = (r.head + r.size) % r.cap;
    r.data[index] = value;
    r.size++;
    out.state = r;
    out.ok = true;
    return out;
}

struct col_ring_pop_result {
    struct col_ring state;
    double value;
    bool ok;
};

/* Pop the oldest element. An empty ring returns ok=false and value=0. */
struct col_ring_pop_result col_ring_pop(struct col_ring r) {
    struct col_ring_pop_result out;
    out.state = r;
    out.value = 0.0;
    out.ok = false;
    if (r.size <= 0 || r.cap <= 0) return out;
    out.value = r.data[r.head];
    out.ok = true;
    r.head = (r.head + 1) % r.cap;
    r.size--;
    out.state = r;
    return out;
}

struct col_ring_value_result {
    double value;
    bool ok;
};

/* Read the oldest element without removing it. */
struct col_ring_value_result col_ring_peek(struct col_ring r) {
    struct col_ring_value_result out;
    out.value = 0.0;
    out.ok = false;
    if (r.size <= 0 || r.cap <= 0) return out;
    out.value = r.data[r.head];
    out.ok = true;
    return out;
}

/* Read by logical offset from the oldest element (0-based). */
struct col_ring_value_result col_ring_get(struct col_ring r, int offset) {
    struct col_ring_value_result out;
    out.value = 0.0;
    out.ok = false;
    if (offset < 0 || offset >= r.size || r.cap <= 0) return out;
    out.value = r.data[(r.head + offset) % r.cap];
    out.ok = true;
    return out;
}

/* ------------------------------------------------------------------ *
 * 4. Flat multi-cell record helpers
 * ------------------------------------------------------------------ */

/* Copy min(available) cells of `count` records with `width` cells each. */
void col_record_copy(double dst[], const double src[], int count, int width) {
    if (count <= 0 || width <= 0) return;
    double total = (double)count * (double)width;
    int nd = lenof(dst);
    int ns = lenof(src);
    if (total > nd) total = nd;
    if (total > ns) total = ns;
    for (int i = 0; i < total; i++) dst[i] = src[i];
}

void col_record_fill(double cells[], int count, int width, double value) {
    if (count <= 0 || width <= 0) return;
    double total = (double)count * (double)width;
    int nc = lenof(cells);
    if (total > nc) total = nc;
    for (int i = 0; i < total; i++) cells[i] = value;
}

/* Reverse records in place without reversing cells inside each record. */
void col_record_reverse(double cells[], int count, int width) {
    if (count <= 1 || width <= 0) return;
    int nc = lenof(cells);
    int max_count = nc / width;
    if (count > max_count) count = max_count;
    for (int i = 0; i < count / 2; i++) {
        int other = count - 1 - i;
        for (int lane = 0; lane < width; lane++) {
            int left = i * width + lane;
            int right = other * width + lane;
            double tmp = cells[left];
            cells[left] = cells[right];
            cells[right] = tmp;
        }
    }
}

/* ------------------------------------------------------------------ *
 * 5. Bit sets stored in 32-bit cells of an int array
 * ------------------------------------------------------------------ */

int col_bitset_word_count(int bits) {
    if (bits <= 0) return 0;
    return (bits + 31) / 32;
}

void col_bitset_clear(int words[], int nwords) {
    if (nwords <= 0) return;
    int n = lenof(words);
    if (nwords > n) nwords = n;
    for (int i = 0; i < nwords; i++) words[i] = 0;
}

void col_bitset_set(int words[], int bit) {
    if (bit < 0) return;
    int word = bit >> 5;
    if (word < 0 || word >= lenof(words)) return;
    words[word] = words[word] | (1 << (bit & 31));
}

void col_bitset_reset(int words[], int bit) {
    if (bit < 0) return;
    int word = bit >> 5;
    if (word < 0 || word >= lenof(words)) return;
    int mask = 1 << (bit & 31);
    if ((words[word] & mask) != 0) {
        words[word] = words[word] - mask;
    }
}

void col_bitset_toggle(int words[], int bit) {
    if (bit < 0) return;
    int word = bit >> 5;
    if (word < 0 || word >= lenof(words)) return;
    words[word] = words[word] ^ (1 << (bit & 31));
}

bool col_bitset_test(const int words[], int bit) {
    if (bit < 0) return false;
    int word = bit >> 5;
    if (word < 0 || word >= lenof(words)) return false;
    return (words[word] & (1 << (bit & 31))) != 0;
}

int col_bitset_count(const int words[], int nwords) {
    if (nwords <= 0) return 0;
    int n = lenof(words);
    if (nwords > n) nwords = n;
    int total = 0;
    for (int i = 0; i < nwords; i++) {
        int value = words[i];
        for (int b = 0; b < 32; b++) {
            if ((value & (1 << b)) != 0) total++;
        }
    }
    return total;
}

#endif
