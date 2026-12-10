import { icon } from '@tonic/tokens';

const paths = {
  prev: 'M6 5v14M18 5 9 12l9 7z',
  play: 'M7 4.5v15L19.5 12z',
  pause: 'M9 6v12m6-12v12',
  next: 'M18 5v14M6 5l9 7-9 7z',
  shuffle:
    'M3 7h3c6 0 6 10 12 10h3M3 17h3c2 0 3.2-1.3 4.3-3M13.7 10c1.1-1.7 2.3-3 4.3-3h3M18 4l3 3-3 3M18 14l3 3-3 3',
  repeat:
    'M4 11V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H4M7 21l-3-3 3-3',
  queue: 'M4 6h16M4 12h16M4 18h10',
  volume: 'M4 9h4l5-4v14l-5-4H4zM16 8a5 5 0 0 1 0 8',
  phone:
    'M9 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
  settings:
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4',
  add: 'M12 6v12M6 12h12',
  folder: 'M3 6h7l2 2h9v11H3z',
  grip: 'M5 9h14M5 15h14',
  close: 'm6 6 12 12M18 6 6 18',
  search: 'M15 15l5 5M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13z',
  down: 'm6 9 6 6 6-6',
  refresh: 'M20 4v5h-5m4.7 0A8 8 0 0 0 4 10m0 10v-5h5m-4.7 0A8 8 0 0 0 20 14',
  check: 'm5 12 4 4L19 6',
  smart: 'M12 4q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8z',
};

export function Icon({
  name,
  size = 'header',
  className,
}: {
  name: keyof typeof paths;
  size?: 'inline' | 'header';
  className?: string;
}) {
  return (
    <svg
      aria-hidden='true'
      className={className}
      width={icon[size]}
      height={icon[size]}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={icon.stroke}
      strokeLinecap='round'
      strokeLinejoin='round'
    >
      <path d={paths[name]} />
    </svg>
  );
}
