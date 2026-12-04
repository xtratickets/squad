import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from './Modal';
import Button from './Button';

interface OptionPickerModalProps {
    /** Product being added; the modal is open while this is set. */
    product: { name: string; price: number } | null;
    options: string[];
    onConfirm: (option: string) => void;
    onClose: () => void;
}

const PickerModal: React.FC<OptionPickerModalProps> = ({ product, options, onConfirm, onClose }) => {
    const [choice, setChoice] = useState('');

    // Portal: ancestors with backdrop-filter would otherwise trap this fixed overlay
    return createPortal(
        <Modal isOpen={!!product} onClose={onClose} title={product?.name ?? ''} maxWidth="400px">
            <label style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'block', marginBottom: '8px' }}>
                CHOOSE AN OPTION
            </label>
            <select
                autoFocus
                value={choice}
                onChange={e => setChoice(e.target.value)}
                style={{ width: '100%', padding: '12px', background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: '8px', fontSize: '16px' }}
            >
                <option value="" style={{ background: '#1a1a1a' }}>Select…</option>
                {options.map(o => (
                    <option key={o} value={o} style={{ background: '#1a1a1a' }}>{o}</option>
                ))}
            </select>
            <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
                <Button variant="secondary" onClick={onClose} style={{ flex: 1 }}>Cancel</Button>
                <Button onClick={() => choice && onConfirm(choice)} disabled={!choice} style={{ flex: 1 }}>
                    Add to order
                </Button>
            </div>
        </Modal>,
        document.body
    );
};

/** Asks for a flavor/option (select) before a product with options is added to a cart.
 *  Keyed by product so the selection resets whenever a different product is picked. */
const OptionPickerModal: React.FC<OptionPickerModalProps> = props => (
    <PickerModal key={props.product?.name ?? 'closed'} {...props} />
);

export default OptionPickerModal;
