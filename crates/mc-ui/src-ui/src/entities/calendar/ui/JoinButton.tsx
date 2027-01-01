import { Video } from 'lucide-react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Button } from '@/shared/ui/button';
import { useTranslation } from 'react-i18next';

/** Opens the event's video call in the browser; `compact` is the icon-only form for dense rows. */
export function JoinButton({ url, compact }: { url: string; compact?: boolean }) {
  const { t } = useTranslation('calendar');
  return (
    <Button
      type="button"
      size={compact ? 'icon-xs' : 'sm'}
      variant={compact ? 'ghost' : 'default'}
      title={compact ? t('joinCall') : undefined}
      aria-label={t('join')}
      onClick={() => void openUrl(url)}
    >
      <Video />
      {!compact && t('join')}
    </Button>
  );
}
