type Parts<P extends string, M> = {
  [
    K in keyof M as K extends P
      ? 'Root'
      : K extends `${P}${infer Rest}`
        ? Rest
        : never
  ]: M[K];
};

/** Regroups ui-sdk's flat exports (AlertDialog, AlertDialogContent, ...) as AlertDialog.Root, AlertDialog.Content, ... */
export function namespace<P extends string, M extends object>(
  prefix: P,
  mod: M,
): Parts<P, M> {
  return Object.fromEntries(
    Object.entries(mod).flatMap(([key, value]) =>
      key === prefix
        ? [['Root', value]]
        : key.startsWith(prefix)
          ? [[key.slice(prefix.length), value]]
          : [],
    ),
  ) as Parts<P, M>;
}
