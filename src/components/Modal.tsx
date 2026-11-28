import { useState } from 'react';

type Props = {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
};

export default function Modal({ title, onClose, children }: Props) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="page-header" style={{ marginBottom: '0.5rem' }}>
          <h2>{title}</h2>
          <button className="btn secondary" onClick={onClose}>
            Close
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function useFormState<T extends Record<string, unknown>>(initial: T) {
  const [form, setForm] = useState(initial);
  const set = (key: keyof T, value: unknown) => setForm((f) => ({ ...f, [key]: value }));
  const reset = (next?: T) => setForm(next ?? initial);
  return { form, set, setForm, reset };
}
