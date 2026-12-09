import { css } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';
import { AlertDialog } from '../ui/alert-dialog.ts';

/** A ghost button that asks before it does something that cannot be taken back in one click. */
export function Confirm({
  trigger,
  title,
  description,
  action,
  onConfirm,
}: {
  trigger: string;
  title: string;
  description: string;
  /** The red button's label. */
  action: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger className={button({ kind: 'ghost' })}>
        {trigger}
      </AlertDialog.Trigger>
      <AlertDialog.Backdrop
        className={css({ position: 'fixed', inset: '[0]', bg: 'bg/70' })}
      />
      <AlertDialog.Content
        className={css({
          position: 'fixed',
          inset: '[0]',
          w: '[26rem]',
          h: 'fit-content',
          maxW: '[calc(100vw - 4rem)]',
          m: 'auto',
          p: '6',
          display: 'flex',
          flexDirection: 'column',
          gap: '4',
          bg: 'surface',
          color: 'text',
          borderWidth: '1px',
          borderColor: 'line',
          rounded: 'hero',
        })}
      >
        <AlertDialog.Title className={css({ textStyle: 'sheetTitle' })}>
          {title}
        </AlertDialog.Title>
        <AlertDialog.Description className={css({ color: 'textSub' })}>
          {description}
        </AlertDialog.Description>
        <div
          className={css({
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '2',
          })}
        >
          <AlertDialog.Close className={button({ kind: 'ghost' })}>
            キャンセル
          </AlertDialog.Close>
          <AlertDialog.Close
            action={onConfirm}
            className={button({ kind: 'danger' })}
          >
            {action}
          </AlertDialog.Close>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}
