import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Printer } from 'lucide-react';
import Modal from './Modal';
import Button from './Button';
import { guestOrderUrl } from '../../utils/guestLinks';

interface QrRoom { id: string; name: string }

interface RoomQrModalProps {
    rooms: QrRoom[];
    venueName: string;
    onClose: () => void;
}

// Inline styles only: the printed copy is cloned from this markup into a blank window
const cardStyle: React.CSSProperties = {
    width: '6.2cm', height: '9.6cm', boxSizing: 'border-box', padding: '0.5cm', background: '#fff', color: '#111',
    display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center',
    border: '1px solid #ddd', borderRadius: '8px', pageBreakInside: 'avoid', breakInside: 'avoid',
    fontFamily: 'Segoe UI, Tahoma, Arial, sans-serif',
};

const RoomQrModal: React.FC<RoomQrModalProps> = ({ rooms, venueName, onClose }) => {
    const [codes, setCodes] = useState<Record<string, string>>({});
    const sheetRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        let cancelled = false;
        void Promise.all(rooms.map(async r => [r.id, await QRCode.toDataURL(guestOrderUrl(r.id), { margin: 1, width: 600, errorCorrectionLevel: 'M' })] as const))
            .then(entries => { if (!cancelled) setCodes(Object.fromEntries(entries)); });
        return () => { cancelled = true; };
    }, [rooms]);

    const handlePrint = () => {
        const w = window.open('', '_blank', 'width=900,height=700');
        if (!w || !sheetRef.current) return;
        w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Room QR codes</title>
            <style>body{margin:0;padding:0.5cm}.sheet{display:flex;flex-wrap:wrap;gap:0.5cm}@media print{@page{margin:0.5cm}}</style></head>
            <body><div class="sheet">${sheetRef.current.innerHTML}</div></body></html>`);
        w.document.close();
        // Wait for the QR images to decode before printing
        w.onload = () => { w.focus(); w.print(); };
    };

    const ready = rooms.every(r => codes[r.id]);

    return (
        <Modal isOpen onClose={onClose} title={rooms.length === 1 ? `QR code — ${rooms[0].name}` : `QR codes (${rooms.length} rooms)`} maxWidth="760px">
            <div ref={sheetRef} style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', justifyContent: 'center' }}>
                {rooms.map(r => (
                    <div key={r.id} style={cardStyle}>
                        <div dir="rtl" style={{ fontSize: '17px', fontWeight: 800, lineHeight: 1.25 }}>{venueName}</div>
                        <div style={{ fontSize: '11px', color: '#888', margin: '4px 0 8px' }}>Scan to Order</div>
                        {codes[r.id]
                            ? <img src={codes[r.id]} alt={`QR ${r.name}`} style={{ width: '4.6cm', height: '4.6cm' }} />
                            : <div style={{ width: '4.6cm', height: '4.6cm' }} />}
                        <div style={{ fontSize: '12px', fontWeight: 700, marginTop: '8px' }}>Room {r.name}</div>
                        <div style={{ fontSize: '10px', color: '#555', marginTop: 'auto', lineHeight: 1.4 }}>
                            <b>Scan this QR code</b><br />to view the menu and place your order
                        </div>
                    </div>
                ))}
            </div>
            <div style={{ display: 'flex', gap: '10px', marginTop: '20px', justifyContent: 'flex-end' }}>
                <Button variant="secondary" onClick={onClose}>Close</Button>
                <Button onClick={handlePrint} disabled={!ready} icon={<Printer size={16} />}>Print</Button>
            </div>
        </Modal>
    );
};

export default RoomQrModal;
