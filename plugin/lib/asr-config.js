import { join } from 'node:path'
import { existsSync } from 'node:fs'

export const projectModel = root => join(root, 'data', 'asr', 'ggml-large-v3-turbo-q5_0.bin')

export function asrConfig(root, env = process.env, exists = existsSync) {
  const model = env.BILI_ASR_MODEL || projectModel(root)
  if (!env.BILI_ASR_MODEL && !exists(model)) return null
  const local = join(root, 'data', 'asr', 'engine', 'whisper-cli.exe')
  return { model, binary: env.BILI_WHISPER_BIN || (exists(local) ? local : 'whisper-cli') }
}
