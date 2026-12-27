import { useAtomValue } from 'jotai';
import { ToastRegion } from '@naporin0624/ui/toast';
import { useT } from '../../i18n/use-t';
import { toastQueueAtom } from '../../atoms/toast';

/** The app's error notices, stacked at the bottom right. */
export const Toast = () => {
  const t = useT();
  return <ToastRegion queue={useAtomValue(toastQueueAtom)} closeLabel={t.toastClose} />;
};
