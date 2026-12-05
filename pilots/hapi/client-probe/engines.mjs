export const engines=Object.freeze(['claude','codex','agy']);
export const engineName=agent=>({claude:'Claude',codex:'Codex',agy:'Gemini (Antigravity)'})[agent]??'에이전트';

export function geminiModels(catalog){
 if(catalog?.success!==true||catalog.error||!Array.isArray(catalog.availableModels))return [];
 return catalog.availableModels.filter(item=>typeof item?.modelId==='string'&&/^gemini-[a-z0-9._-]+$/i.test(item.modelId));
}
