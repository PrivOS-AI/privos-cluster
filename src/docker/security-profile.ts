import type { RuntimeSecurityProfile } from '../types/index.js';
import { RUNTIME_SECURITY_PROFILES } from '../types/index.js';
import browserSandboxSeccomp from './seccomp/browser-sandbox.json' with { type: 'json' };

/**
 * Per-profile HostConfig overrides, shared by the managed container manager and
 * the self-hosted local-runtime driver so both apply the same hardening change.
 *
 * browser-sandbox: lets Chromium create its own user/pid/net namespaces.
 * The seccomp JSON (src/docker/seccomp/browser-sandbox.json, see the README
 * beside it) is passed inline, so no file is needed on the node. The pid limit
 * covers an idle stack plus the per-session peak of a browser (about 160) for
 * the agreed session cap, with headroom.
 */
const PROFILE_PID_LIMIT: Record<RuntimeSecurityProfile, number> = { 'browser-sandbox': 1024 };
const PROFILE_SECCOMP: Record<RuntimeSecurityProfile, string> = {
	'browser-sandbox': JSON.stringify(browserSandboxSeccomp),
};

/**
 * `null` keeps Docker's default seccomp and the caller's own default pid limit.
 * Throws on a profile name this build does not know, instead of silently
 * dropping the hardening change.
 */
export function profileHostConfig(
	profile: RuntimeSecurityProfile | null,
	defaultPidsLimit: number,
): { SecurityOpt: string[]; PidsLimit: number } {
	if (profile === null) return { SecurityOpt: ['no-new-privileges:true'], PidsLimit: defaultPidsLimit };
	if (!(RUNTIME_SECURITY_PROFILES as readonly string[]).includes(profile)) {
		throw new Error(`unknown_security_profile:${String(profile)}`);
	}
	return {
		SecurityOpt: ['no-new-privileges:true', `seccomp=${PROFILE_SECCOMP[profile]}`],
		PidsLimit: PROFILE_PID_LIMIT[profile],
	};
}
