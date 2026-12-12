# Instructions agents — dépôt SvelteForge

Ce fichier concerne les contributions à ce monorepo. **Il ne décrit pas les projets scaffoldés** : leurs conventions sont générées par `packages/svforge/src/scaffolded-agents.ts` dans l’`AGENTS.md` livré au consommateur. Ne confonds pas ces deux publics.

## Produit et architecture

SvelteForge est un boilerplate de démarrage, pas une bibliothèque de composants ni un clone de shadcn/ui. Le template `base` fournit les fondations; les capacités optionnelles restent des modules composables. Avant d’ajouter une fonctionnalité ou un composant, cherche d’abord une implémentation existante dans `templates/*/src/lib/components/svforge/` ou les composants officiels de Skeleton.

- Le registre de composants est organisé en `primitives/`, `ui/`, `layout/`.
- Skeleton est la source par défaut des primitives UI; les projets peuvent choisir explicitement une autre bibliothèque. Respecte toute sélection humaine et réutilise ses composants. N’installe, n’enregistre ou ne remplace jamais une bibliothèque UI, et ne crée pas de primitive générique, sans demande humaine explicite. Les composants plus riches viennent de `@skeletonlabs/skeleton-svelte` par défaut.
- La copy UI statique passe par Paraglide. Toute nouvelle clé doit exister dans les catalogues FR et EN.
- Le CSS global du scaffold est câblé dans `src/routes/layout.css`; le thème Skeleton complet est dans `src/lib/styles/svelteforge-theme.css`. N’ajoute pas de couche générique de tokens/styles sans besoin répété non couvert par Skeleton/Tailwind.
- Svelte 5 runes uniquement; pas de patterns Svelte 4 (`on:click`, `<slot>`, `$app/stores`).

## Propriété de l'écosystème Svelte

- `sv create` possède le bootstrap SvelteKit, les addons `sv add` officiels les intégrations génériques lorsqu'ils satisfont le contrat et se composent réellement, et `sv migrate` les migrations Svelte/Kit. N'ajoute pas de générateur SvelteKit parallèle.
- SVForge possède ses overlays spécifiques : Skeleton, FR/EN et contexte projet, politique d'auth/admin, modules `@svforge/*`, checker et upgrade de ses propres recipes. Ne délègue jamais une frontière de sécurité à une simple page UI.
- Avant une fondation générique, vérifie l'addon publié dans la version de `sv` supportée et teste les fichiers générés et les transformations dans le bon ordre. « Official first » ne signifie pas superposer aveuglément deux addons qui écrivent les mêmes fichiers.
- La matrice d'ownership et les chevauchements sont dans [`packages/svforge/docs/structural-duplication.md`](packages/svforge/docs/structural-duplication.md); la politique et les preuves de compatibilité SvelteKit sont dans [`packages/svforge/docs/sveltekit-compatibility.md`](packages/svforge/docs/sveltekit-compatibility.md). Les promotions de CLI/framework passent par une PR et un pin exact; réutilise l’intégration auth/DB officielle livrée dans #547 et respecte la procédure de publication déjà mise en place dans `docs/RELEASE.md`.

## Templates et artefacts générés

Les sources scaffoldées vivent sous `packages/*/templates/`. Le prebuild n’embarque que `templates/*/src/**` et `templates/*/root/**`; les fichiers ailleurs dans un template ne sont pas livrés. Après toute modification de template, exécute le prebuild/build du package pour régénérer les artefacts versionnés. Ne modifie jamais à la main les fichiers marqués AUTO-GENERATED, notamment `packages/*/src/templates.ts`.

### Contexte agent et fichiers générés

Inspecte d’abord les sources canoniques et les tests concernés. N’ouvre pas par défaut les gros payloads générés/embarqués : `packages/*/src/templates.ts` (issu des templates), `packages/svforge/src/module-recipes.ts` (issu des manifests et templates des modules), `packages/svforge/templates/base/src/lib/assets/brand-favicons.ts` (données encodées depuis `packages/svforge/brand/`), ainsi que les petits index générés `packages/svforge/src/{changelog,skeleton-inventory,recipe-version,compat-manifest}.ts`. Pour les recipes, préfère `packages/*/templates/` et `packages/*/package.json`; pour les favicons, `packages/svforge/brand/`; pour les changelogs, les `CHANGELOG.md` des packages. `packages/svforge/scripts/prebuild.ts` décrit la génération.

Ces fichiers restent suivis et peuvent être consultés explicitement pour une tâche qui porte sur le build, la génération, l’artefact livré ou son débogage. Les exclusions de `.graphifyignore` sont une aide à l’indexation Graphify, pas une frontière de sécurité ni une garantie pour tous les agents : conserve visibles les sources, tests, manifests et autres fichiers utiles à la vérification.

## Workflow

- Pour une issue, travaille dans le worktree dédié, à partir de `origin/main` à jour; ne pousse pas sur `main`.
- TDD pour les changements de comportement : test comportemental rouge, implémentation minimale, puis refactor.
- Valide selon le périmètre : `bun run test`, `bun run lint`, `bun run typecheck`, `bun run build:all`, et les profils concernés de `bash scripts/test-scaffold.sh`.
- `CONTRIBUTING.md` donne le processus court; `docs/RELEASE.md` est l’unique procédure de versioning/publication. Pour un changement livré, ajoute normalement un Changeset avec package(s), impact `patch`/`minor`/`major` et résumé utilisateur; aucun format de titre/commit n’est imposé. Les changements docs/tests sans impact publiable peuvent omettre le fichier. Si un addon `@svforge/*` est bumpé, inclure aussi `svforge: patch` pour republier son manifeste de compatibilité exact.
- Avant d’écrire de la documentation, cherche une source existante à réutiliser. Ne crée un document que pour une responsabilité nécessaire et maintenue indépendamment.

## Conventions d’implémentation

- Composants : classes/presets Skeleton et Tailwind, pas de CSS brut; `cn()` et prop `class`; `HTMLAttributes<T>` de `svelte/elements`; `$bindable()` déclaré dans l’interface Props.
- Icônes Phosphor : consomme-les via `#lib/icons/index.js`; les imports profonds `phosphor-svelte/lib/*` sont réservés aux définitions dans `src/lib/icons/`.
- Un contrôle de thème partagé utilise `ui/ThemeToggle.svelte`; ne crée pas de contrôle local dupliqué.
- Le checker de design-system est livré avec le scaffold : garde ses règles de structure, primitives et utilitaires alignées sur son inventaire généré.

## Graphify (facultatif)

Le dépôt partage uniquement `graphify-out/graph.json`, une carte d’architecture consultable pour les revues assistées par IA. Elle est indicative : elle ne remplace ni le code source ni les validations. Le manifeste, rapports, HTML, caches et métadonnées Graphify restent locaux et ignorés par Git.

Si Graphify est installé, tu peux actualiser les sorties locales avec `bun run graphify:update` (jamais la commande brute) quand cela aide ton travail. N’ajoute pas les sorties Graphify dans les PR fonctionnelles ou correctives et ne force jamais l’ajout de fichiers ignorés. Le graphe partagé est rafraîchi séparément dans une PR de maintenance dédiée, basée sur `main` à jour; ne le régénère pas à chaque changement ni après chaque rebase. La PR de maintenance doit inclure seulement le graphe s’il a changé. Les PR existantes qui contiennent d’anciens changements Graphify doivent conserver le graphe partagé de `main`, retirer leurs changements Graphify propres et ne jamais réintroduire `manifest.json`; ne rebase pas de branches d’autrui ni leur travail fonctionnel sans coordination.

Graphify 0.9.72 fournit un merge driver optionnel qui fait l’union des nœuds et arêtes. Il peut aider lors d’un conflit local, mais ne garantit ni la fraîcheur ni la cohérence du graphe et sa configuration locale n’est pas exécutée par GitHub lors d’une fusion distante. Ne l’installe pas automatiquement, ne modifie pas les hooks Git et ne compte pas dessus pour éviter les conflits distants. Aucun contrôle CI ne requiert Graphify.
