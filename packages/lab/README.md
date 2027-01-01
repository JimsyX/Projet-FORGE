# @eco/lab — Forge Lab (au coffre)

Forge Lab éprouve une amélioration de Forge **avant** qu'elle puisse aller plus loin.

> **En clair** : quand tu proposes un changement du code de Forge (page « Améliorer Forge »),
> Forge Lab le passe en six étapes et te montre le résultat. Rien n'est exécuté sur ton appareil,
> rien n'est intégré. Si tu l'autorises, il produit un fichier `.patch` que Git sait appliquer,
> avec une empreinte qui révèle toute modification faite après coup.

## Les six étapes (niveau 1, phase 12c)

1. **Copie de travail** : à partir du commit de Forge téléchargé ; la version de référence ne change pas.
2. **Application** : chaque fichier changé doit faire partie de Forge Builder et être représentable dans un patch.
3. **Contrôles** instantanés d'Evolution : zones, secrets, syntaxe. Les tests de Forge tournent sur GitHub (niveau 2, 12d).
4. **Fonctionnalités existantes** : parties de Forge touchées et suites de tests à exécuter, d'après le Blueprint.
5. **Résultats** : prête, ou bloquée (avec l'étape en cause).
6. **Ton autorisation** : permission « Approuver une amélioration de Forge » (`lab.approve`), toujours demandée, et seulement par l'humain.

```ts
import { runLab, buildPatch, verifyPatch } from '@eco/lab';

const report = runLab({ title, author, repo, base: { commit, tree }, proposed, checks, zones, now: new Date() });
const { text, sha256 } = await buildPatch(header, base.tree, proposed); // après l'autorisation
const { ok, problems } = await verifyPatch(text, (p) => canPropose(p, zones));
```

Vérifier un patch reçu, depuis `main` : `node .github/scripts/verify-lab-patch.ts fichier.patch`.

`src/patch.ts` n'importe rien, pour pouvoir être exécuté directement par Node.
