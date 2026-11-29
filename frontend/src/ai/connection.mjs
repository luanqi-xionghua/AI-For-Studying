import { harnessRequest } from './providers.mjs';
import { runHarness } from './harness.mjs';
const nonChat = /embed|whisper|transcri|tts|speech|dall-e|gpt-image|moderation|rerank|davinci|babbage|realtime|sora/i;
// Harness 读不到列表时的原话形如 "https://host/anthropic/v1/models?limit=1000 answered 404"。
// 404 / 405 / 501 说明这个网关没有开放模型列表接口（常见于只提供 /v1/messages 的 Anthropic 兼容入口），不是地址或密钥填错。
const noListing=/^(\S+) answered (404|405|501)\b/;
export function listingFailure(message) {
  const hit=noListing.exec(String(message||'')); if(!hit) return null;
  let where=hit[1]; try { where=new URL(hit[1]).pathname } catch { /* 保留原样 */ }
  return `这个接口没有提供模型列表（${where} 返回 ${hit[2]}），请直接填写模型名称。`;
}
export async function listModels(options) {
  let result;
  try { result=await runHarness(harnessRequest({...options,model:'model-discovery'},'models'),{signal:AbortSignal.any([options.signal,AbortSignal.timeout(25000)].filter(Boolean))}); }
  catch(cause) { const hint=listingFailure(cause?.message); if(hint) throw Error(hint,{cause}); throw cause; }
  const models=result.models.filter(m=>!nonChat.test(m.id)); return {models,hidden:result.hidden+result.models.length-models.length};
}
export async function testConnection(preset,apiKey='',signal) {
  const start=Date.now(); await runHarness(harnessRequest({...preset,apiKey,messages:[{role:'user',content:'Reply OK.'}]},'ping'),{signal:AbortSignal.any([signal,AbortSignal.timeout(45000)].filter(Boolean))});
  return {ms:Date.now()-start,note:'DeepSeek Harness'};
}
