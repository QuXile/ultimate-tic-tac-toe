export function modal(close: () => void) {
  return (dialog: HTMLDialogElement) => {
    function outside(event: PointerEvent) {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) close();
    }
    dialog.showModal();
    dialog.addEventListener('pointerdown', outside);
    return () => {
      dialog.removeEventListener('pointerdown', outside);
      dialog.close();
    };
  };
}
