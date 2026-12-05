/* SPDX-License-Identifier: GPL-3.0-only */
/* BUNKI's fm1-dock module on the computer: a fake host (hb_host_t) runs the module as fm1-dock would
 * (init, note, ui, render every 256 frames, draw in between), with a scripted performance.
 *   - the sound's hash, and the same performance as a script for build/bunki (bunki/host): the two
 *     hashes must be equal, so the module's queue gives the engine's bits
 *   - the screen at a few moments (PPM), and the text lines as they are drawn
 *   - rand() must never be called: it aborts */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../bunki/bunki_module.c"

static uint16_t fb[240 * 240];
static uint32_t now_ms;
static uint8_t store[256];
static int stored = -1;
static FILE *script;
static char notes[256];                          /* this block's note lines: after its controls, as render takes them */
static void note_line(long ms, const char *what, int key, int vel)
{
    size_t n = strlen(notes);
    snprintf(notes + n, sizeof notes - n, "%ld %s %d %d\n", ms, what, key, vel);
}

static uint32_t h_ms(void) { return now_ms; }
static uint32_t h_ticks(void) { return now_ms * 24000u; }
static void h_log(const char *s) { printf("log: %s\n", s); }
static void h_log_u32(const char *s, uint32_t v) { printf("log: %s %08x\n", s, v); }
static void h_fill(int32_t x, int32_t y, int32_t w, int32_t h, uint16_t c)
{
    int32_t i, j;
    for (j = y; j < y + h; j++) for (i = x; i < x + w; i++)
        if (i >= 0 && i < 240 && j >= 0 && j < 240) fb[j * 240 + i] = c;
}
static void h_text(int32_t x, int32_t y, int32_t w, uint32_t big, const char *s, uint16_t fg, uint32_t center)
{
    int32_t n = (int32_t)strlen(s), cw = big ? 16 : 8, i, x0;
    (void)center;
    h_fill(x, y, w, big ? 32 : 16, 0);           /* cleared, then each character as a block (no font here) */
    x0 = x + (w - n * cw) / 2;
    for (i = 0; i < n; i++)
        if (s[i] != ' ') h_fill(x0 + i * cw + 1, y + 3, cw - 2, (big ? 32 : 16) - 6, fg);
    printf("text y=%3d: %s\n", y, s);
}
static void h_cv_begin(int32_t w, int32_t h, uint16_t bg) { (void)w; (void)h; (void)bg; }
static void h_cv_rect(int32_t x, int32_t y, int32_t w, int32_t h, uint16_t c) { (void)x; (void)y; (void)w; (void)h; (void)c; }
static void h_cv_line(int32_t a, int32_t b, int32_t c, int32_t d, uint16_t e) { (void)a; (void)b; (void)c; (void)d; (void)e; }
static void h_cv_pixel(int32_t x, int32_t y, uint16_t c) { (void)x; (void)y; (void)c; }
static void h_cv_text(int32_t x, int32_t y, uint32_t b, const char *s, uint16_t c) { (void)x; (void)y; (void)b; (void)s; (void)c; }
static void h_cv_blit(int32_t x, int32_t y) { (void)x; (void)y; }
static void h_led(uint32_t id, uint32_t on) { (void)id; (void)on; }
static uint32_t h_rand(void) { fprintf(stderr, "rand() called: the module must not use random numbers\n"); abort(); }
static int h_load(void *p, uint32_t n) { if (stored != (int)n) return -1; memcpy(p, store, n); return 0; }
static void h_save(const void *p, uint32_t n) { memcpy(store, p, n); stored = (int)n; printf("saved %u bytes\n", n); }
static void h_midi_send(uint32_t a, uint32_t b, uint32_t c) { printf("midi out: %02x %u %u\n", a, b, c); }
static uint32_t h_master(void) { return 4096; }
static void h_blit(int32_t x, int32_t y, int32_t w, int32_t h, const uint16_t *px)
{
    int32_t i, j;
    for (j = 0; j < h; j++) for (i = 0; i < w; i++)
        if (x + i >= 0 && x + i < 240 && y + j >= 0 && y + j < 240)
            fb[(y + j) * 240 + x + i] = (uint16_t)(px[j * w + i] >> 8 | px[j * w + i] << 8);
}
static int32_t h_text_w(uint32_t big, const char *s) { return (int32_t)strlen(s) * (big ? 16 : 8); }

static hb_host_t HOST = {HB_ABI, sizeof(hb_host_t), h_ms, h_ticks, h_log, h_log_u32, h_fill, h_text, h_cv_begin, h_cv_rect,
    h_cv_line, h_cv_pixel, h_cv_text, h_cv_blit, h_led, h_rand, h_load, h_save, h_midi_send, h_master, h_blit, h_text_w};

static void shot(const char *path)
{
    FILE *f = fopen(path, "wb");
    int i;
    fprintf(f, "P6\n240 240\n255\n");
    for (i = 0; i < 240 * 240; i++) {
        unsigned char c[3] = {(unsigned char)((fb[i] >> 8) & 0xF8), (unsigned char)((fb[i] >> 3) & 0xFC), (unsigned char)((fb[i] << 3) & 0xF8)};
        fwrite(c, 1, 3, f);
    }
    fclose(f);
}

/* what the module's controls are now, as script lines (Q16 / Q8 values printed exactly) */
static int32_t last[20];
static long ms_of(uint32_t b) { return (long)(((uint64_t)b * 256000u + 44099u) / 44100u); }
static void log_state(uint32_t b)
{
    static const char *CH[BK_NCHOPS] = {"off", "gate", "arp"}, *TP[BK_NTOPOS] = {"local", "global", "ring"};
    const int32_t now[16] = {st.seed, st.u, EVO[st.evo], st.eps, st.lift, st.gain, st.npart, rate_q8(st.rate),
                             st.cents, st.glide, st.chop, st.hold, st.topo, st.timbre, freeze, st.oct};
    long ms = ms_of(b);
    if (now[0] != last[0]) fprintf(script, "%ld seed %d\n", ms, now[0]);
    if (now[1] != last[1]) fprintf(script, "%ld u %.16f\n", ms, now[1] / 65536.0);
    if (now[2] != last[2]) fprintf(script, "%ld D %.16f\n", ms, now[2] / 65536.0);
    if (now[3] != last[3]) fprintf(script, "%ld eps %.16f\n", ms, now[3] / 65536.0);
    if (now[4] != last[4]) fprintf(script, "%ld lift %s\n", ms, now[4] ? "sqrt" : "lin");
    if (now[5] != last[5]) fprintf(script, "%ld gain %.16f\n", ms, now[5] / 256.0);
    if (now[6] != last[6]) fprintf(script, "%ld npart %d\n", ms, now[6]);
    if (now[7] != last[7]) fprintf(script, "%ld rate %.16f\n", ms, now[7] / 256.0);
    if (now[8] != last[8]) fprintf(script, "%ld cents %d\n", ms, now[8]);
    if (now[9] != last[9]) fprintf(script, "%ld glide %.16f\n", ms, now[9] / 65536.0);
    if (now[10] != last[10]) fprintf(script, "%ld chop %s\n", ms, CH[now[10]]);
    if (now[11] != last[11]) fprintf(script, "%ld hold %d\n", ms, now[11]);
    if (now[12] != last[12]) fprintf(script, "%ld topo %s\n", ms, TP[now[12]]);
    if (now[13] != last[13]) fprintf(script, "%ld timbre %d\n", ms, now[13]);
    if (now[14] != last[14]) fprintf(script, "%ld freeze %d\n", ms, now[14]);
    if (now[15] != last[15]) fprintf(script, "%ld oct %d\n", ms, now[15]);
    memcpy(last, now, sizeof now);
}

static void press(uint32_t btn) { hb_module.ui(HB_EV_BTN_DOWN | btn, 0); hb_module.ui(HB_EV_BTN_UP | btn, 0); }

static void turn(uint32_t enc, int32_t clicks, int32_t per_event)
{
    while (clicks) {
        int32_t a = clicks > 0 ? (clicks < per_event ? clicks : per_event) : (-clicks < per_event ? clicks : -per_event);
        hb_module.ui(HB_EV_ENC | enc, a);
        clicks -= a;
    }
}

int main(int argc, char **argv)
{
    const char *dir = argc > 1 ? argv[1] : ".";
    static int32_t buf[512];
    uint64_t h = 1469598103934665603ull;
    uint32_t b, i, N = 4800;
    char p[512];
    FILE *raw;
    snprintf(p, sizeof p, "%s/sim_script.txt", dir);
    script = fopen(p, "w");
    snprintf(p, sizeof p, "%s/sim.raw", dir);
    raw = fopen(p, "wb");
    memset(last, 0x55, sizeof last);
    if (argc > 2 && !strcmp(argv[2], "oldrec")) {   /* a record saved before the octave: read as it was */
        memset(&st, 0, sizeof st);
        st.magic = REC_MAGIC; st.u = 1 << 15; st.seed = 7; st.npart = 4; st.rate = 48; st.cents = 1100;
        st.glide = 49152; st.oct = 2;
        memcpy(store, &st, REC_OLD);
        stored = (int)REC_OLD;
        if (hb_module.init(&HOST)) return 1;
        printf("oldrec (%u of %u bytes): seed %d cents %d oct %d\n", REC_OLD, (unsigned)sizeof st, st.seed, st.cents, st.oct);
        return 0;
    }
    if (hb_module.abi != HB_ABI || hb_module.init(&HOST)) return 1;
    for (b = 0; b < N; b++) {
        long ms = ms_of(b);
        notes[0] = 0;
        if (b == 20) { hb_module.note(0, 60, 100); note_line(ms, "on", 60, 100); }       /* a pure sine */
        if (b == 400 || b == 800 || b == 1200) turn(HB_ENC_KNOB1, 16, 1);              /* 2, 4, 8 */
        if (b == 1400) turn(HB_ENC_KNOB2, 12, 1);                                     /* twice the steps */
        if (b == 1600) turn(HB_ENC_KNOB1, 182, 1);                                    /* the window */
        if (b == 1900) turn(HB_ENC_SELECT, -40, 1);                                   /* out of it, finely */
        if (b == 2100) { press(HB_BTN_ARP); turn(HB_ENC_ALGORITHM, 2, 1); }           /* CHOP GATE, 6 sines */
        if (b == 2400) { hb_module.note(0, 67, 90); note_line(ms, "on", 67, 90); turn(HB_ENC_KNOB3, 30, 5); }
        if (b == 2600) { press(HB_BTN_PLAY); hb_module.note(0, 60, 0); hb_module.note(0, 67, 0);
                         note_line(ms, "off", 60, 0); note_line(ms, "off", 67, 0); }  /* HOLD, keys let go */
        if (b == 1000) press(HB_BTN_OCT_UP);                                          /* period 4 sounding: +1 */
        if (b == 2700) { press(HB_BTN_OCT_DOWN); press(HB_BTN_OCT_DOWN); }            /* HOLD's notes: to -1 */
        if (b == 2800) { press(HB_BTN_GLO); press(HB_BTN_ARP); turn(HB_ENC_KNOB4, -8, 4); }   /* ALL, ARP */
        if (b == 3500) { hb_module.ui(HB_EV_KEY_DOWN | 11u, 0); note_line(ms, "on", 64, 100);   /* keys E4, G5 */
                         hb_module.ui(HB_EV_KEY_DOWN | 26u, 90); note_line(ms, "on", 79, 90); }
        if (b == 3900) { int t; for (t = 0; t < 5; t++) press(HB_BTN_OCT_UP); }      /* to +3, held there */
        if (b == 4300) { hb_module.ui(HB_EV_KEY_UP | 11u, 0); note_line(ms, "off", 64, 0);
                         hb_module.ui(HB_EV_KEY_UP | 26u, 0); note_line(ms, "off", 79, 0); }
        if (b == 3000) { press(HB_BTN_REC); size_t l = strlen(notes);                 /* MUTATE */
                         snprintf(notes + l, sizeof notes - l, "%ld mutate\n", ms); }
        if (b == 3200) { press(HB_BTN_SEQ); press(HB_BTN_SEQ); turn(HB_ENC_PRESETS, -6, 2); }   /* EVOLVE fast */
        if (b == 3700) { press(HB_BTN_EDIT); press(HB_BTN_FX); }                      /* FREEZE, TIMBRE */
        if (b == 4000) { press(HB_BTN_EDIT); press(HB_BTN_SEQ); press(HB_BTN_GLO); }  /* on, EVOLVE off, RING */
        if (b == 4400) press(HB_BTN_PLAY);                                            /* HOLD off: they end */
        log_state(b);                                 /* init's settings at 0, then each block's changes */
        fputs(notes, script);
        memset(buf, 0, sizeof buf);
        hb_module.render(buf, 256);
        for (i = 0; i < 512; i++) {
            int32_t s = buf[i] > 32767 ? 32767 : buf[i] < -32767 ? -32767 : buf[i];
            h = (h ^ (uint16_t)s) * 1099511628211ull;
            if (raw) { int16_t v = (int16_t)s; fwrite(&v, 2, 1, raw); }
        }
        now_ms = (uint32_t)(((uint64_t)(b + 1) * 256000u) / 44100u);
        hb_module.draw(b == 0);
        if (b == 390 || b == 790 || b == 1590 || b == 2590 || b == 3390 || b == 3890 || b == 4390) {
            snprintf(p, sizeof p, "%s/sim_%04u.ppm", dir, b);
            hb_module.draw(0);
            shot(p);
        }
    }
    hb_module.ui(HB_EV_BTN_DOWN | HB_BTN_SAVE, 0);
    fprintf(script, "%ld end\n", ms_of(N));
    fclose(script);
    if (raw) fclose(raw);
    hb_module.release();
    printf("frames %u  hash %016llx\n", N * 256u, (unsigned long long)h);
    return 0;
}
