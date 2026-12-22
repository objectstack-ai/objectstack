// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The wording of an access upgrade refusal's findings (ADR-0126 §6 wall 3),
 * shared by every install door that asks for their acknowledgement: the
 * install-local door in this package, and a host's own install door
 * (objectstack#42663), so one finding reads the same wherever it is asked.
 *
 * The findings are the answer of `security.accessUpgradeCheck`, which
 * plugin-security registers; this package takes no dependency on it, so the
 * shapes here are the parts of that answer an install door reads.
 */

/** A finding of the access upgrade check, as an install door reads it (`access-upgrade-report.ts`). */
export type AccessFinding = Record<string, any>;

/** The report behind a `findings` answer, by family. */
export interface AccessUpgradeFindings {
    orphans: AccessFinding[];
    reEnablements: AccessFinding[];
    collisions: AccessFinding[];
    brokenReferences: AccessFinding[];
    uncoveredDenies: AccessFinding[];
    /** [ruling 7882563871] The listed adjustments this upgrade asks an acknowledgement for; absent from an older check. */
    adjustments?: AccessFinding[];
}

/** The check's answer, as an install door reads it (`access-upgrade-check.ts` declares it). */
export type AccessUpgradeCheckAnswer =
    | { outcome: 'clean'; adjustments?: AccessFinding[] | null }
    | {
        outcome: 'findings';
        findingSet: string;
        adjustments?: AccessFinding[] | null;
        findings: AccessUpgradeFindings;
    }
    | { outcome: 'stopped'; stop?: string; reading: string; error?: string };

/** The finding's sentence as the check worded it for the reader's locale (#42711), else this module's English. */
const said = (finding: AccessFinding, english: string): string =>
    typeof finding.describe === 'string' && finding.describe !== '' ? finding.describe : english;

/**
 * One finding per line, for the refusal's `details.findings`: what it is and
 * what un-made it. A check handed the reader's locale worded each finding
 * itself (`describe`), and that sentence is kept.
 */
export function describeAccessFindings(report: AccessUpgradeFindings): AccessFinding[] {
    const out: AccessFinding[] = [];
    const reEnabled = new Set(report.reEnablements.map((r) => `${r.type}:${r.name}`));
    for (const r of report.reEnablements) {
        const candidates = (r.candidates as Array<{ name: string; positions: string[] }>);
        const through = candidates.flatMap((c) => c.positions ?? []);
        out.push({
            kind: 're-enablement', type: r.type, name: r.name, packageId: r.packageId, candidates,
            describe: said(r, `${r.type} '${r.name}' is switched off in this system and the upgrade no longer ships it; `
                + `the package ships ${candidates.map((c) => `'${c.name}'`).join(', ')} with no switch, `
                + 'active by default — suspected to be its new name'
                + (through.length > 0 ? `, granted through position(s) ${[...new Set(through)].map((p) => `'${p}'`).join(', ')}` : '')
                + '.'),
        });
    }
    for (const o of report.orphans) {
        if (reEnabled.has(`${o.type}:${o.name}`)) continue;
        out.push({
            kind: 'orphan', type: o.type, name: o.name, packageId: o.packageId, switchedOff: o.switchedOff,
            describe: said(o, `${o.type} '${o.name}' carries a ${o.switchedOff ? 'switch-off' : 'switch'} in this system, `
                + 'and the upgrade no longer ships it, so the switch would cover nothing.'),
        });
    }
    for (const col of report.collisions) {
        out.push({
            kind: 'collision', type: 'sharing_rule', name: col.rule, rowId: col.rowId, organizationId: col.organizationId,
            describe: said(col, `the upgrade declares sharing rule '${col.rule}', whose name a sharing rule authored in this system `
                + 'holds, so the declared rule would be served nowhere in that scope.'),
        });
    }
    for (const b of report.brokenReferences) {
        const missing = (b.missing as Array<{ kind: string; name: string }>);
        out.push({
            kind: 'broken-reference', type: b.type, name: b.name,
            ...(b.rowId !== undefined ? { rowId: b.rowId, organizationId: b.organizationId ?? null } : {}),
            missing,
            describe: said(b, `${b.type === 'permission' ? 'permission set' : 'sharing rule'} '${b.name}', authored in this system, `
                + `names ${missing.map((m) => `${m.kind} '${m.name}'`).join(', ')}, which the upgrade no longer ships.`),
        });
    }
    for (const u of report.uncoveredDenies) {
        const fields = (u.fields as Array<{ field: string; denies: string }>);
        out.push({
            kind: 'uncovered-deny', type: 'permission', name: u.customerSet, managedSet: u.managedSet, object: u.object, fields,
            describe: said(u, `the upgraded set '${u.managedSet}' denies ${fields.map((f) => `${f.denies} on '${f.field}'`).join(', ')}, `
                + `and permission set '${u.customerSet}', authored in this system and granting '${u.object}', has no entry `
                + 'for it, so the field stays open through it.'),
        });
    }
    // [ruling 7882563871] An adjustment this upgrade changes, as the check
    // listed it: its sentence, and the one that says it needs acknowledging.
    for (const a of report.adjustments ?? []) {
        out.push({
            kind: 'access-adjustment', ...a,
            describe: `${String(a.describe ?? '')}${a.acknowledgement?.describe ? ` ${a.acknowledgement.describe}` : ''}`,
        });
    }
    return out;
}
