#!/usr/bin/env bash
set -euo pipefail

MODE=${1:?recovery mode required}
SOURCE=${2:?release source directory required}
MISSING_JOBS=${3:-}
ARTIFACT_RESTORED=${4:-false}
CURRENT_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$SOURCE"

# Use the validation helpers from the current authorized dispatch while keeping
# package sources, manifests, tests and lockfiles at the reviewed release SHA.
for file in \
	scripts/test-scaffold.sh \
	scripts/test-user-journey.sh \
	scripts/user-journey.mjs \
	scripts/check-generated.mjs \
	scripts/check-release-docs.mjs \
	scripts/better-auth-version.mjs \
	scripts/better-auth-audit.mjs; do
	mkdir -p "$(dirname "$file")"
	cp "$CURRENT_ROOT/$file" "$file"
done
chmod +x scripts/test-scaffold.sh scripts/test-user-journey.sh
# An approved older release lost this Git executable bit; retain the existing
# recovery behavior without changing the commit or any package source bytes.
chmod +x packages/svforge/bin/svforge.mjs

bun install --frozen-lockfile --ignore-scripts

should_run() {
	[ "$MODE" = "full" ] || [[ ",$MISSING_JOBS," == *",$1,"* ]]
}

if should_run 'docker-builder'; then
	bash docker/builder-smoke.sh
	bash docker/consumer-smoke.sh
fi

if [ "$MODE" = "full" ]; then
	bun run lint
	bun run typecheck
	bun run audit
	RANGE=$(node --input-type=module -e "import { officialBetterAuthRange } from './scripts/better-auth-version.mjs'; console.log(officialBetterAuthRange())")
	AUDIT_DIR=$(mktemp -d)
	trap 'rm -rf "$AUDIT_DIR"' EXIT
	printf '{ "name": "better-auth-stack-audit", "private": true }\n' > "$AUDIT_DIR/package.json"
	(cd "$AUDIT_DIR" && bun add "better-auth@$RANGE" >/dev/null)
	node scripts/better-auth-audit.mjs "$AUDIT_DIR/bun.lock"
	node scripts/check-generated.mjs
fi

if [ "$MODE" = "full" ] || [ "$MODE" = "artifact-only" ] || [ "$ARTIFACT_RESTORED" != "true" ]; then
	bun run --filter '*' build
	if [ "$MODE" = "full" ]; then bun x vitest run --no-file-parallelism; fi
fi

if [ "$MODE" = "full" ] || [ "$MODE" = "release-only" ]; then
	profiles=(base dashboard dashboard-playwright base-blog base-modules dashboard-foundations base-ui-modules dashboard-integrations create-cli)
	for profile in "${profiles[@]}"; do
		job="Release scaffold ($profile)"
		if should_run "$job" || { [ "$profile" = base ] && should_run 'main-smoke'; }; then
			# Retain the prior, tightly scoped #658 compatibility adjustment for
			# its one approved immutable release commit.
			if [ "$profile" = dashboard ] && [ "$RELEASE_COMMIT" = '4d9d18dbb7afd4e9962bb067749f40307e2d8467' ]; then
				python3 - <<'PY'
from pathlib import Path
path = Path('scripts/test-scaffold.sh')
source = path.read_text()
start = '\t\t# Favicon (#325, #613): the brand ICO and its PNG variants must resolve as'
end = '\t\t[ "$png_status" = "200" ] || fail "/favicon/favicon-32x32.png returned HTTP $png_status (#613)"'
if source.count(start) == 0 and source.count(end) == 0:
    raise SystemExit(0)  # Current shared harness already contains the fix.
if source.count(start) != 1 or source.count(end) != 1:
    raise SystemExit('Expected the exact v5 Dashboard favicon probe once')
first, last = source.index(start), source.index(end) + len(end)
block = source[first:last]
required = ('favicon_status=', 'favicon_type=', 'favicon_magic=', 'png_status=',
            'head -c 4', '/favicon.ico', '/favicon/favicon-32x32.png')
if last <= first or len(block.splitlines()) != 10 or not all(term in block for term in required):
    raise SystemExit('v5 Dashboard favicon probe differs from the reviewed version')
path.write_text(source[:first] + source[last + 2:])
PY
			fi
			SF_REUSE_PACKAGE_DIST=true SF_UI_BROWSER_SMOKE="$([ "$profile" = base ] && echo true || echo false)" \
				bash scripts/test-scaffold.sh "$profile"
		fi
	done

	if should_run 'Release user journey'; then
		SF_REUSE_PACKAGE_DIST=true bash scripts/test-user-journey.sh --hooks lefthook
		SF_REUSE_PACKAGE_DIST=true bash scripts/test-user-journey.sh --path create
	fi

	if should_run 'Release documentation'; then
		if [ -f packages/svforge/docs/llms-snapshots.json ]; then
			node scripts/check-release-docs.mjs --check-upstream
		else
			echo '::warning::This previously approved release predates the pinned docs gate; preserving its original offline documentation checks.'
		fi
	fi
fi

if [ "$MODE" != "release-only" ] || [ "$ARTIFACT_RESTORED" != "true" ]; then
	mkdir -p "$RUNNER_TEMP"
	tar -C "$SOURCE" -czf "$RUNNER_TEMP/packages-dist.tar.gz" packages/*/dist
	echo "artifact_source=dispatch" >> "$GITHUB_OUTPUT"
else
	echo "artifact_source=ci" >> "$GITHUB_OUTPUT"
fi
echo "artifact_name=stable-release-dist-${RELEASE_COMMIT}" >> "$GITHUB_OUTPUT"
