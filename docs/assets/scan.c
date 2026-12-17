#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

enum { N = 1 << 20, ROUNDS = 256 };

#ifdef __GNUC__
__attribute__((noinline))
#endif
uint64_t scan(const uint32_t *a, size_t n, uint32_t threshold) {
    uint64_t sum = 0;
    for (size_t i = 0; i < n; ++i) {
        if (a[i] >= threshold) sum += a[i];
    }
    return sum;
}

int main(void) {
    uint32_t *a = malloc(N * sizeof(*a));
    if (!a) return 1;
    uint32_t seed = 42;
    for (size_t i = 0; i < N; ++i) {
        seed = seed * 1664525u + 1013904223u;
        a[i] = seed >> 16;
    }
    uint64_t result = 0;
    for (unsigned r = 0; r < ROUNDS; ++r)
        result += scan(a, N, 32768u + r);
    printf("%llu\n", (unsigned long long)result);
    free(a);
    return 0;
}
