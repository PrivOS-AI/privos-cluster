/**
 * Installation-bot credential for a local (SELF_HOSTED_LOCAL) runtime.
 *
 * A managed app gets `PRIVOS_AGENT_BOT_CREDENTIAL` / `PRIVOS_AGENT_BOT_USER_ID`
 * through the fleet reconfigure command; the app SDK reads exactly these two
 * env keys on every Hub call. A local runtime container is otherwise created
 * with only the three runtime-v3 trust keys, so the Hub hands the pair to this
 * driver (`PUT /v3/runtimes/:runtimeId/agent-bot-credential`), which stores it
 * and recreates the ACTIVE container with the two keys added.
 *
 * Stored per installation, not per runtime: an upgrade activates a new runtime
 * for the same installation, and it must start already holding the credential.
 * One 0600 file per installation inside the 0700 state dir; the value is never
 * logged or returned (the receipt carries only ids and the delivery version).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { writeFileAtomic } from '../atomic-write.js';
import { ContractError } from './errors.js';

export const AGENT_BOT_CREDENTIAL_ENV_KEY = 'PRIVOS_AGENT_BOT_CREDENTIAL';
export const AGENT_BOT_USER_ID_ENV_KEY = 'PRIVOS_AGENT_BOT_USER_ID';

export interface AgentBotCredentialRequest {
	runtime_id: string;
	bot_user_id: string;
	token: string;
	delivery_version: number;
}

export interface AgentBotCredential {
	botUserId: string;
	token: string;
	/** The Hub's delivery version that wrote this pair; a lower one is refused as stale. */
	deliveryVersion?: number;
}

const REQUEST_KEYS = ['bot_user_id', 'delivery_version', 'runtime_id', 'token'];
const BOT_USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
// Printable ASCII, no whitespace: the value becomes one `KEY=value` Docker env entry.
const TOKEN_RE = /^[\x21-\x7e]{16,1024}$/;

export function validateAgentBotCredentialRequest(value: unknown): AgentBotCredentialRequest {
	if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ContractError('agent-bot credential request must be an object');
	const body = value as Record<string, unknown>;
	if (Object.keys(body).sort().join(',') !== REQUEST_KEYS.join(',')) throw new ContractError('agent-bot credential request has unexpected fields');
	if (typeof body.runtime_id !== 'string') throw new ContractError('runtime_id must be a string');
	if (typeof body.bot_user_id !== 'string' || !BOT_USER_ID_RE.test(body.bot_user_id)) throw new ContractError('bot_user_id is invalid');
	if (typeof body.token !== 'string' || !TOKEN_RE.test(body.token)) throw new ContractError('token is invalid');
	if (!Number.isSafeInteger(body.delivery_version) || (body.delivery_version as number) < 1) {
		throw new ContractError('delivery_version must be a positive integer');
	}
	return body as unknown as AgentBotCredentialRequest;
}

export function agentBotCredentialEnv(credential: AgentBotCredential | null): string[] {
	if (!credential) return [];
	return [`${AGENT_BOT_CREDENTIAL_ENV_KEY}=${credential.token}`, `${AGENT_BOT_USER_ID_ENV_KEY}=${credential.botUserId}`];
}

export class AgentBotCredentialStore {
	constructor(private readonly dir: string) {}

	private fileFor(installationId: string): string {
		return path.join(this.dir, `${createHash('sha256').update(installationId).digest('hex')}.json`);
	}

	async read(installationId: string): Promise<AgentBotCredential | null> {
		try {
			const parsed = JSON.parse(await fs.readFile(this.fileFor(installationId), 'utf8')) as Partial<AgentBotCredential>;
			if (typeof parsed.botUserId !== 'string' || typeof parsed.token !== 'string') return null;
			return {
				botUserId: parsed.botUserId,
				token: parsed.token,
				...(Number.isSafeInteger(parsed.deliveryVersion) ? { deliveryVersion: parsed.deliveryVersion } : {}),
			};
		} catch (err: any) {
			if (err?.code === 'ENOENT') return null;
			throw err;
		}
	}

	async write(installationId: string, credential: AgentBotCredential): Promise<void> {
		await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
		await writeFileAtomic(this.fileFor(installationId), JSON.stringify(credential));
	}

	async delete(installationId: string): Promise<void> {
		await fs.rm(this.fileFor(installationId), { force: true });
	}
}
