import { useId, useState } from 'react';
import type { Messages } from '../../i18n/messages';
import { useT } from '../../i18n/use-t';
import type { ConnState } from '../../obs/connection';
import type { ConnSettings } from '../../app/obs-session';
import { IconButton } from '@naporin0624/ui/icon-button';
import { EyeIcon, EyeOffIcon, PlugIcon, UnplugIcon } from '@naporin0624/ui/icons';
import { TextField } from '@naporin0624/ui/text-field';
import { barCls, rowCls } from '../styles.css';
import { passwordCls, statusCls, urlCls } from './styles.css';

const label = (t: Messages, s: ConnState): string => {
  switch (s.kind) {
    case 'idle':
      return t.connectIdle;
    case 'connecting':
      return t.connectConnecting(s.attempt);
    case 'open':
      return t.connectOpen;
    case 'waiting':
      return t.connectWaiting(Math.ceil(s.retryInMs / 100) / 10, s.attempt);
    case 'auth_failed':
      return t.connectAuthFailed;
  }
};

const useRevealUntilOpen = (open: boolean) => {
  const [revealed, setRevealed] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setRevealed(false);
  }
  return [revealed, () => setRevealed((r) => !r)] as const;
};

type PasswordProps = { value: string; onChange: (value: string) => void; isDisabled: boolean; isOpen: boolean };

const PasswordField = ({ value, onChange, isDisabled, isOpen }: PasswordProps) => {
  const t = useT();
  const id = useId();
  const [revealed, toggleReveal] = useRevealUntilOpen(isOpen);
  const revealLabel = revealed ? t.connectHide : t.connectReveal;
  return (
    <div className={passwordCls}>
      <TextField id={id} label={t.connectPassword} labelPlacement="side" type={revealed ? 'text' : 'password'} value={value} onChange={onChange} isDisabled={isDisabled} autoComplete="off" />
      <IconButton aria-label={revealLabel} tooltip={revealLabel} aria-controls={id} onPress={toggleReveal}>
        {revealed ? <EyeOffIcon /> : <EyeIcon />}
      </IconButton>
    </div>
  );
};

/** Both texts of an open connection take the width of the longer one, so the row does not move between them. */
const ConnectStatus = ({ state, checking }: { state: ConnState; checking: boolean }) => {
  const t = useT();
  const open = state.kind === 'open';
  return (
    <span role="status" className={statusCls} data-kind={open && checking ? 'checking' : state.kind} data-reserve={open ? t.connectChecking : undefined}>
      {open && checking ? t.connectChecking : label(t, state)}
    </span>
  );
};

type Props = {
  initial: ConnSettings;
  state: ConnState;
  /** The scene collection is being checked: edits are not sent yet. */
  checking?: boolean;
  onConnect: (s: ConnSettings) => void;
  onDisconnect: () => void;
};

export const ConnectPanel = ({ initial, state, checking = false, onConnect, onDisconnect }: Props) => {
  const t = useT();
  const [url, setUrl] = useState(initial.url);
  const [password, setPassword] = useState(initial.password);
  const [adopted, setAdopted] = useState(initial);
  if (adopted.url !== initial.url || adopted.password !== initial.password) {
    setAdopted(initial);
    setUrl(initial.url);
    setPassword(initial.password);
  }
  const active = state.kind === 'open' || state.kind === 'connecting' || state.kind === 'waiting';
  const submitLabel = active ? t.connectDisconnect : t.connectConnect;

  return (
    <form
      className={`${rowCls} ${barCls}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (active) onDisconnect();
        else onConnect({ url, password });
      }}
    >
      <div className={urlCls}>
        <TextField label={t.connectUrl} labelPlacement="side" value={url} onChange={setUrl} isDisabled={active} />
      </div>
      <PasswordField value={password} onChange={setPassword} isDisabled={active} isOpen={state.kind === 'open'} />
      <IconButton type="submit" aria-label={submitLabel} tooltip={submitLabel} variant={active ? 'outline' : 'solid'}>
        {active ? <UnplugIcon /> : <PlugIcon />}
      </IconButton>
      <ConnectStatus state={state} checking={checking} />
    </form>
  );
};
