export type MaterialKind = 'skin' | 'hair' | 'cloth' | 'other';

/** Range un matériau d'après son nom (convention des GLB BoréalFX : skin/peau, hair/cheveux, cloth/tissu/vêtement). */
export function classify(name: string): MaterialKind {
  if (/hair|cheveu|eyebrow|sourcil|lash|cil/i.test(name)) return 'hair';
  if (/skin|peau|body|corps|face|visage/i.test(name)) return 'skin';
  if (/cloth|tissu|v[eê]tement|shirt|pant|jacket|dress|fabric/i.test(name)) return 'cloth';
  return 'other';
}
