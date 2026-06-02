#include <string.h>
#include <emscripten.h>
#include "voAAC.h"
#include "cmnMemory.h"

/* The VisualOn API function table + mem operators are stateless and shared;
 * per-encoder state lives in the opaque VO_HANDLE, so concurrent encoders are
 * safe (important: serverless handles concurrent requests in one instance). */
static VO_AUDIO_CODECAPI g_api;
static int g_api_ready = 0;
static VO_MEM_OPERATOR g_mem;

static void ensure_api(void) {
  if (g_api_ready) return;
  memset(&g_api, 0, sizeof(g_api));
  voGetAACEncAPI(&g_api);
  g_mem.Alloc = cmnMemAlloc; g_mem.Copy = cmnMemCopy; g_mem.Free = cmnMemFree;
  g_mem.Set = cmnMemSet; g_mem.Check = cmnMemCheck;
  g_api_ready = 1;
}

/* Open an AAC-LC encoder. Returns an opaque handle (0 on failure). adtsUsed=1. */
EMSCRIPTEN_KEEPALIVE
void* vo_aac_open(int sampleRate, int bitRate, int channels) {
  VO_CODEC_INIT_USERDATA user; AACENC_PARAM p; VO_HANDLE h = 0;
  ensure_api();
  user.memflag = VO_IMF_USERMEMOPERATOR; user.memData = &g_mem;
  if (g_api.Init(&h, VO_AUDIO_CodingAAC, &user) != VO_ERR_NONE) return 0;
  memset(&p, 0, sizeof(p));
  p.sampleRate = sampleRate; p.bitRate = bitRate;
  p.nChannels = (short)channels; p.adtsUsed = 1;
  if (g_api.SetParam(h, VO_PID_AAC_ENCPARAM, &p) != VO_ERR_NONE) { g_api.Uninit(h); return 0; }
  return h;
}

/* Encode one frame (channels*1024 samples). Returns ADTS bytes written, or <0. */
EMSCRIPTEN_KEEPALIVE
int vo_aac_encode(void* h, const short* pcm, int pcmBytes, unsigned char* out, int outCap) {
  VO_CODECBUFFER input; VO_CODECBUFFER output; VO_AUDIO_OUTPUTINFO info;
  if (!h) return -1;
  memset(&input, 0, sizeof(input)); memset(&output, 0, sizeof(output)); memset(&info, 0, sizeof(info));
  input.Buffer = (unsigned char*)pcm; input.Length = pcmBytes;
  g_api.SetInputData(h, &input);
  output.Buffer = out; output.Length = outCap;
  if (g_api.GetOutputData(h, &output, &info) != VO_ERR_NONE) return -1;
  return (int)output.Length;
}

EMSCRIPTEN_KEEPALIVE
void vo_aac_close(void* h) { if (h) g_api.Uninit(h); }
