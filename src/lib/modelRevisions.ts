/** Hugging Face commit each model is pinned to, so a moved branch or a hijacked repo cannot swap the weights we run. */
export const MODEL_REVISIONS: Record<string, string> = {
  'onnx-community/Qwen3-0.6B-ONNX': '79346d370dfae34801d26993fda9ae2372900fd0',
  'onnx-community/Qwen2.5-0.5B-Instruct': '22942cb7d7ba4cc81bb4673549ca4d4614469b5e',
  'onnx-community/whisper-base': '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
  'Xenova/multilingual-e5-small': '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
  'Xenova/m2m100_418M': '9c374f0b7aca709787cea97b047bfbbd1559d177',
};

export const revisionOf = (repo: string): string => {
  const r = MODEL_REVISIONS[repo];
  if (!r) throw new Error(`No pinned revision for model ${repo}`);
  return r;
};
