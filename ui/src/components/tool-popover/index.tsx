import type { ReactNode } from 'react';
import { IconButton, type IconButtonProps } from '@naporin0624/ui/icon-button';
import { ChevronDownIcon } from '@naporin0624/ui/icons';
import { Popover } from '@naporin0624/ui/popover';
import { rowCls, rowsCls, triggerIconCls } from './styles.css';

export type ToolItem = { id: string; label: string; icon: ReactNode; onAction: () => void };

type RowProps = { items: readonly ToolItem[]; close: () => void };

const ToolRow = ({ items, close }: RowProps) => (
  <div className={rowCls}>
    {items.map((item) => (
      <IconButton
        key={item.id}
        aria-label={item.label}
        tooltip={item.label}
        onPress={() => {
          item.onAction();
          close();
        }}
      >
        {item.icon}
      </IconButton>
    ))}
  </div>
);

type Props = { label: string; icon: ReactNode; rows: readonly (readonly ToolItem[])[]; unavailable?: IconButtonProps['unavailable'] };

/** One toolbar button standing for a family of icon actions; picking one runs it and closes the popover. */
export const ToolPopover = ({ label, icon, rows, unavailable }: Props) => (
  <Popover
    aria-label={label}
    trigger={
      <IconButton aria-label={label} tooltip={label} unavailable={unavailable}>
        <span className={triggerIconCls}>
          {icon}
          <ChevronDownIcon size={8} />
        </span>
      </IconButton>
    }
  >
    {({ close }) => (
      <div className={rowsCls}>
        {rows.map((items) => (
          <ToolRow key={items.map((i) => i.id).join(' ')} items={items} close={close} />
        ))}
      </div>
    )}
  </Popover>
);
