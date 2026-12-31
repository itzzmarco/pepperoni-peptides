import { describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { LeaveFoot } from '../../components/LeaveGuard';

describe('LeaveFoot', () => {
  it('builds new buttons for the leave question, so tapping Keep editing can’t turn into Save', () => {
    // Without a key React reuses the Save button's element for Keep editing. Going back then makes the button being
    // tapped a submit button again, and the browser submits the form.
    const guard = { leaving: true, keep: { current: null }, stay() {}, leave() {} } as unknown as Parameters<typeof LeaveFoot>[0]['guard'];
    const foot = LeaveFoot({ guard, children: null }) as ReactElement<{ children: ReactElement[] }>;
    expect(foot.props.children[1].key).not.toBeNull();
  });
});
