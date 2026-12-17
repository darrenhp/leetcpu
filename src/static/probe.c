/* Build: cc -O2 -g -std=c11 -pthread probe.c -o probe */
#define _POSIX_C_SOURCE 200809L
#include <pthread.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static _Alignas(64) _Atomic uint64_t counters[16];

static void *increment(void *target) {
    _Atomic uint64_t *counter = target;
    for (size_t i = 0; i < 10000000; ++i)
        atomic_fetch_add_explicit(counter, 1, memory_order_relaxed);
    return NULL;
}

static int sharing(int padded) {
    pthread_t workers[2];
    int index = padded ? 8 : 1;
    if (pthread_create(&workers[0], NULL, increment, &counters[0]) ||
        pthread_create(&workers[1], NULL, increment, &counters[index]))
        return 1;
    if (pthread_join(workers[0], NULL) || pthread_join(workers[1], NULL))
        return 1;
    printf("%llu\n", (unsigned long long)(counters[0] + counters[index]));
    return 0;
}

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    if (!strcmp(argv[1], "share")) return sharing(0);
    if (!strcmp(argv[1], "pad")) return sharing(1);
    int random_order = !strcmp(argv[1], "shuffle");
    if (!random_order && strcmp(argv[1], "linear")) return 2;
    enum { pages = 32768, stride = 4096, repeats = 512 };
    unsigned char *buf = NULL;
    if (posix_memalign((void **)&buf, stride, (size_t)pages * stride)) return 1;
    static size_t offsets[pages];
    uint32_t seed = 42;
    for (size_t i = 0; i < pages; ++i) {
        offsets[i] = i * stride + (i % 64) * 64;
        buf[offsets[i]] = (unsigned char)(i % 256);
    }
    if (random_order) {
        for (size_t i = pages - 1; i; --i) {
            seed = seed * 1664525u + 1013904223u;
            size_t j = seed % (i + 1);
            size_t tmp = offsets[i];
            offsets[i] = offsets[j];
            offsets[j] = tmp;
        }
    }
    uint64_t sum = 0;
    for (size_t r = 0; r < repeats; ++r)
        for (size_t i = 0; i < pages; ++i)
            sum += ((volatile unsigned char *)buf)[offsets[i]];
    printf("%llu\n", (unsigned long long)sum);
    free(buf);
    return 0;
}
