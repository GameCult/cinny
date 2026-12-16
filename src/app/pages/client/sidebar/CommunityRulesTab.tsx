import React from 'react';
import { Icon, Icons } from 'folds';
import { useAtom } from 'jotai';
import { SidebarAvatar, SidebarItem, SidebarItemTooltip } from '../../../components/sidebar';
import { communityRulesModalOpenAtom } from '../../../state/communityRulesModal';

export function CommunityRulesTab() {
  const [open, setOpen] = useAtom(communityRulesModalOpenAtom);

  return (
    <SidebarItem active={open}>
      <SidebarItemTooltip tooltip="Community Rules">
        {(triggerRef) => (
          <SidebarAvatar
            as="button"
            ref={triggerRef}
            outlined
            aria-label="Community Rules"
            title="Community Rules"
            onClick={() => setOpen(true)}
          >
            <Icon src={Icons.OrderList} filled={open} />
          </SidebarAvatar>
        )}
      </SidebarItemTooltip>
    </SidebarItem>
  );
}
