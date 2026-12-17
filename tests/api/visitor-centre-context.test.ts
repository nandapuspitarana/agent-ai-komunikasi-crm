// The widget's visitor profile prompt block: a centre the visitor asks about is not their workspace.
// "What time does the IDX centre open?" was answered "...the Indonesia Stock Exchange Tower 2 centre, where
// your workspace is located..." because every detected centre was listed as "Workspace Centre".
import { describe, expect, it } from 'vitest';
import { findCentre, findCentresByEmail } from '@/lib/centres-directory';
import { buildVisitorContext, findMemberCentre } from '@/lib/visitor-centre-context';

const IDX = 'Indonesia Stock Exchange Tower 2';

describe('findMemberCentre', () => {
  it('uses only what the host app sent: centre, workspace, a centre email that names one centre', () => {
    expect(findMemberCentre({ requestCentre: IDX })?.name).toBe(IDX);
    expect(findMemberCentre({ requestWorkspace: IDX })?.name).toBe(IDX);
    expect(findMemberCentre({ storedWorkspace: IDX })?.name).toBe(IDX);
    expect(findMemberCentre({})).toBeUndefined();
  });

  it('ignores a centre email shared by several centres', () => {
    const shared = 'sales@my.ceosuite.com';
    expect(findCentresByEmail(shared).length).toBeGreaterThan(1);
    expect(findMemberCentre({ emailCenter: shared })).toBeUndefined();
  });
});

describe('buildVisitorContext', () => {
  it('a centre named in a question is the centre asked about, never "your workspace"', () => {
    const p = buildVisitorContext({ askedCentre: IDX, city: 'Jakarta' });
    expect(p).toContain(`• Centre The Visitor Is Asking About: ${IDX}`);
    expect(p).toContain(`• Asked Centre Operating Hours: ${findCentre(IDX)!.hours}`);
    expect(p).not.toContain('Workspace Centre');
    expect(p).not.toMatch(/personali[sz]e/i);
    expect(p).toContain('Do not call any centre "your workspace"');
  });

  it('a member centre from the host app is their workspace and answers are personalised to it', () => {
    const p = buildVisitorContext({ memberCentre: findCentre(IDX), askedCentre: IDX, city: 'Jakarta' });
    expect(p).toContain(`• Visitor's Own Workspace Centre (from their account): ${IDX}`);
    expect(p).toContain(`The visitor works at ${IDX}`);
    expect(p).not.toContain('Centre The Visitor Is Asking About');
    expect(p).not.toContain('Do not call any centre');
  });

  it('a member asking about another centre gets both, named apart', () => {
    const p = buildVisitorContext({ memberCentre: findCentre(IDX), askedCentre: 'Singapore Land Tower' });
    expect(p).toContain(`Own Workspace Centre (from their account): ${IDX}`);
    expect(p).toContain('• Centre The Visitor Is Asking About: Singapore Land Tower');
    expect(p).toContain('which is not their own centre');
  });

  it('adds nothing when nothing is known', () => {
    expect(buildVisitorContext({})).toBe('');
  });
});
