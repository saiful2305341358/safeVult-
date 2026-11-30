import { Wand2 } from 'lucide-react';
import { useState } from 'react';
import { Button, Modal } from '../../ui/components/index.js';
import { GeneratorPanel } from './Generator.js';

/** [Generate] next to a password field: D16 as a modal with [Use this password] (AppFlow D13/D16). */
export function GenerateButton({ onUse }: { onUse: (pw: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        iconLeft={<Wand2 aria-hidden="true" className="size-4" strokeWidth={1.75} />}
        onClick={() => {
          setOpen(true);
        }}
      >
        Generate
      </Button>
      <Modal
        open={open}
        title="Password generator"
        onClose={() => {
          setOpen(false);
        }}
      >
        <GeneratorPanel
          onUse={(pw) => {
            onUse(pw);
            setOpen(false);
          }}
        />
      </Modal>
    </>
  );
}
