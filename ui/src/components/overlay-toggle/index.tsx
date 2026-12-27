import { useId } from 'react';
import type { IconButtonProps } from '@naporin0624/ui/icon-button';
import { ToggleIconButton, type ToggleIconButtonProps } from '@naporin0624/ui/toggle-icon-button';

type Props = Pick<ToggleIconButtonProps, 'isSelected' | 'onPress' | 'children'> & { label: string; unavailable?: IconButtonProps['unavailable'] };

/** ToggleIconButton has no `unavailable`, so this gives it IconButton's: focusable, deaf to presses, reason told. */
export const OverlayToggle = ({ label, unavailable, onPress, ...rest }: Props) => {
  const reasonId = useId();
  const reason = unavailable?.reason;
  return (
    <>
      <ToggleIconButton
        {...rest}
        aria-label={label}
        aria-describedby={reason === undefined ? undefined : reasonId}
        tooltip={reason === undefined ? label : `${label} (${reason})`}
        isPending={unavailable !== undefined}
        onPress={onPress}
      />
      {reason === undefined ? null : (
        <span id={reasonId} hidden>
          {reason}
        </span>
      )}
    </>
  );
};
