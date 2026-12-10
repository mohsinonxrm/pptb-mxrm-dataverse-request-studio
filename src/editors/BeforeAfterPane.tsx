// Before and after (#231): Update and Upsert can read the row just before
// sending and again just after, and Results shows what changed, plug-ins and
// rollups included. Off by default; saved with the request.
import { Body1, Caption1, Checkbox, tokens } from '@fluentui/react-components';
import { BranchCompare20Filled } from '@fluentui/react-icons';
import { PaneHead } from './PaneHead';
import type { RequestGroup } from '../registry/requestTypes';

export function BeforeAfterPane({
  checked,
  onChange,
  group,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  group: RequestGroup;
}) {
  return (
    <div>
      <PaneHead
        icon={BranchCompare20Filled}
        title="Before and after"
        sub="Read the row before and after sending, and compare them in Results."
        group={group}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 720 }}>
        <Checkbox
          checked={checked}
          onChange={(_, d) => onChange(!!d.checked)}
          label="Compare before and after"
        />
        <Body1>
          Execute reads the whole row (a GET), sends the request, then reads the row again. Results
          lists every column that changed, including ones a plug-in, workflow or rollup changed.
        </Body1>
        <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>
          The reads run as you, without the request&rsquo;s headers. A failed read never stops the
          request. With no row before (an upsert that creates it), Results lists the columns it set.
        </Caption1>
      </div>
    </div>
  );
}
