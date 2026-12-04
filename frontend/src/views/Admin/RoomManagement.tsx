import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { adminService } from '../../services/admin.service';
import { Plus, Edit, Check, X, Trash2, ChevronLeft, ChevronRight, QrCode } from 'lucide-react';
import RoomQrModal from '../../components/common/RoomQrModal';
import { systemService } from '../../services/system.service';
import DataTable from '../../components/common/DataTable';
import Button from '../../components/common/Button';
import { Input } from '../../components/common/FormElements';
import GlassPanel from '../../components/common/GlassPanel';
import BulkActionBar from '../../components/common/BulkActionBar';
import { useSelection, runBulk } from '../../hooks/useSelection';
import type { Room } from '../../types';

const RoomManagement: React.FC = () => {
    const [rooms, setRooms] = useState<Room[]>([]);
    const sel = useSelection();
    const { prune } = sel;
    useEffect(() => { prune(rooms.map(r => r.id)); }, [rooms, prune]);
    const [isEditing, setIsEditing] = useState<string | null>(null);
    const [isCreating, setIsCreating] = useState(false);
    const [qrRooms, setQrRooms] = useState<Room[] | null>(null);
    const [venueName, setVenueName] = useState('');

    useEffect(() => {
        systemService.getSettings().then(res => setVenueName(res.data?.systemName ?? '')).catch(() => { /* card falls back to blank name */ });
    }, []);
    const [formData, setFormData] = useState({ name: '', category: '', pricePerHour: 0, minMinutes: 0, displayOrder: 0, status: 'available' });
    const [loading, setLoading] = useState(true);

    const [page, setPage] = useState(1);
    const [pageSize] = useState(10);
    const [totalPages, setTotalPages] = useState(1);
    const [totalRooms, setTotalRooms] = useState(0);

    const loadRooms = async () => {
        try {
            const res = await adminService.getRooms({ page, pageSize });
            setRooms(res.data.data || res.data); // Support both structures
            setTotalPages(res.data.totalPages || 1);
            setTotalRooms(res.data.total || 0);
        } catch (err) {
            console.error('Error loading rooms', err);
        } finally {
            setLoading(false);
        }
    };


    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { void loadRooms(); }, [page]);

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            await adminService.createRoom(formData);
            setIsCreating(false);
            setFormData({ name: '', category: '', pricePerHour: 0, minMinutes: 0, displayOrder: 0, status: 'available' });
            loadRooms();
            toast.success('Room created successfully');
        } catch (err: unknown) {
            const msg = err && typeof err === 'object' && 'response' in err
                ? (err as { response?: { data?: { error?: string } } }).response?.data?.error : undefined;
            toast.error(msg || 'Error creating room');
        }
    };

    const handleUpdate = async (id: string, e: React.FormEvent) => {
        e.preventDefault();
        try {
            await adminService.updateRoom(id, formData);
            setIsEditing(null);
            loadRooms();
            toast.success('Room updated successfully');
        } catch (err: unknown) {
            const msg = err && typeof err === 'object' && 'response' in err
                ? (err as { response?: { data?: { error?: string } } }).response?.data?.error : undefined;
            toast.error(msg || 'Error updating room');
        }
    };

    const startEdit = (room: Room) => {
        setIsEditing(room.id);
        setFormData({
            name: room.name,
            category: room.category,
            pricePerHour: room.pricePerHour,
            minMinutes: room.minMinutes,
            displayOrder: room.displayOrder || 0,
            status: room.status
        });
    };

    const handleDelete = async (id: string) => {
        if (!window.confirm('Are you sure you want to delete this room?')) return;
        try {
            await adminService.deleteRoom(id);
            loadRooms();
            toast.success('Room deleted successfully');
        } catch (err: unknown) {
            const msg = err && typeof err === 'object' && 'response' in err
                ? (err as { response?: { data?: { error?: string } } }).response?.data?.error : undefined;
            toast.error(msg || 'Error deleting room');
        }
    };

    const handleBulkDelete = async () => {
        if (!window.confirm(`Delete ${sel.selected.size} room(s)? Rooms with history or an active session will be skipped.`)) return;
        await runBulk(sel.ids, id => adminService.deleteRoom(id), 'Deleted');
        sel.clear();
        void loadRooms();
    };

    const handleBulkStatus = async (status: string) => {
        // Occupied rooms are driven by sessions; never override them from here.
        const targets = rooms.filter(r => sel.selected.has(r.id) && r.status !== 'occupied');
        if (targets.length === 0) return toast.error('Occupied rooms cannot be changed manually');
        await runBulk(targets.map(r => r.id), id => adminService.updateRoom(id, { status }), `Set to ${status}`);
        sel.clear();
        void loadRooms();
    };

    const columns = [
        {
            header: 'Room Name',
            key: 'name',
            render: (r: Room) => isEditing === r.id ? (
                <Input
                    value={formData.name}
                    onChange={e => setFormData({ ...formData, name: e.target.value })}
                />
            ) : r.name
        },
        {
            header: 'Category',
            key: 'category',
            render: (r: Room) => isEditing === r.id ? (
                <Input
                    value={formData.category}
                    onChange={e => setFormData({ ...formData, category: e.target.value })}
                />
            ) : (
                <span className="badge">{r.category}</span>
            )
        },
        {
            header: 'Price/Hr',
            key: 'pricePerHour',
            render: (r: Room) => isEditing === r.id ? (
                <Input
                    type="number"
                    value={formData.pricePerHour}
                    onChange={e => setFormData({ ...formData, pricePerHour: parseFloat(e.target.value) })}
                />
            ) : `EGP ${(r.pricePerHour || 0).toFixed(2)}`
        },
        {
            header: 'Status',
            key: 'status',
            render: (r: Room) => (
                <span style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    fontSize: '11px',
                    background: r.status === 'available' ? 'rgba(0, 230, 118, 0.1)' : 'rgba(255, 82, 82, 0.1)',
                    color: r.status === 'available' ? 'var(--primary)' : 'var(--danger)',
                    fontWeight: '600',
                    textTransform: 'uppercase'
                }}>
                    {r.status}
                </span>
            )
        },
        {
            header: 'Display Order',
            key: 'displayOrder',
            render: (r: Room) => isEditing === r.id ? (
                <Input
                    type="number"
                    value={formData.displayOrder}
                    onChange={e => setFormData({ ...formData, displayOrder: parseInt(e.target.value) || 0 })}
                />
            ) : r.displayOrder || 0
        }
    ];

    if (loading) return <div style={{ color: 'var(--text-muted)' }}>Loading rooms...</div>;

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '30px', height: '100%', paddingBottom: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
                <h2 style={{ fontSize: '24px', fontWeight: '600' }}>Room Management</h2>
                <Button onClick={() => setIsCreating(true)} icon={<Plus size={18} />}>
                    Add New Room
                </Button>
            </div>

            {isCreating && (
                <GlassPanel style={{ padding: '30px', marginBottom: '20px', flexShrink: 0 }}>
                    <h3 style={{ marginBottom: '20px', color: 'var(--primary)' }}>Create Room</h3>
                    <form onSubmit={handleCreate} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '20px' }}>
                        <Input placeholder="Name" value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} required />
                        <Input placeholder="Category" value={formData.category} onChange={e => setFormData({ ...formData, category: e.target.value })} required />
                        <Input type="number" placeholder="Price Per Hour" value={formData.pricePerHour} onChange={e => setFormData({ ...formData, pricePerHour: parseFloat(e.target.value) })} required />
                        <Input type="number" placeholder="Min Minutes" value={formData.minMinutes} onChange={e => setFormData({ ...formData, minMinutes: parseInt(e.target.value) })} required />
                        <Input type="number" placeholder="Display Order (Optional)" value={formData.displayOrder} onChange={e => setFormData({ ...formData, displayOrder: parseInt(e.target.value) || 0 })} />
                        <div style={{ display: 'flex', gap: '10px' }}>
                            <Button type="submit">Create</Button>
                            <Button type="button" variant="secondary" onClick={() => setIsCreating(false)}>Cancel</Button>
                        </div>
                    </form>
                </GlassPanel>
            )}

            <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <BulkActionBar count={sel.selected.size} onClear={sel.clear}>
                    <Button size="small" variant="secondary" onClick={() => handleBulkStatus('available')}>Set available</Button>
                    <Button size="small" variant="secondary" onClick={() => handleBulkStatus('maintenance')}>Set maintenance</Button>
                    <Button size="small" variant="secondary" onClick={() => handleBulkStatus('cleaning')}>Set cleaning</Button>
                    <Button size="small" variant="secondary" onClick={() => setQrRooms(rooms.filter(r => sel.selected.has(r.id)))} icon={<QrCode size={14} />}>QR codes</Button>
                    <Button size="small" variant="secondary" onClick={handleBulkDelete} icon={<Trash2 size={14} />} style={{ color: 'var(--danger)' }}>Delete</Button>
                </BulkActionBar>

                <DataTable
                    selectable
                    selectedIds={sel.selected}
                    onSelectionChange={sel.setSelected}
                    data={rooms}
                    columns={columns}
                    searchKey="name"
                    searchPlaceholder="Search rooms..."
                    actions={(r) => (
                        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                            {isEditing === r.id ? (
                                <>
                                    <Button onClick={(e: React.MouseEvent) => handleUpdate(r.id, e)} size="small" variant="primary"><Check size={16} /></Button>
                                    <Button onClick={() => setIsEditing(null)} size="small" variant="secondary"><X size={16} /></Button>
                                </>
                            ) : (
                                <>
                                    <Button onClick={() => setQrRooms([r])} size="small" variant="secondary" title="Room QR code">
                                        <QrCode size={16} />
                                    </Button>
                                    <Button onClick={() => startEdit(r)} size="small" variant="secondary">
                                        <Edit size={16} />
                                    </Button>
                                    <Button onClick={() => handleDelete(r.id)} size="small" variant="secondary" style={{ color: 'var(--danger)' }}>
                                        <Trash2 size={16} />
                                    </Button>
                                </>
                            )}
                        </div>
                    )}
                />

                {qrRooms && qrRooms.length > 0 && <RoomQrModal rooms={qrRooms} venueName={venueName} onClose={() => setQrRooms(null)} />}

                {totalPages > 1 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(255,255,255,0.02)', padding: '12px 24px', borderRadius: '12px', border: '1px solid var(--border)' }}>
                        <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                            Showing page {page} of {totalPages} ({totalRooms} total rooms)
                        </div>
                        <div style={{ display: 'flex', gap: '8px' }}>
                            <Button
                                variant="secondary"
                                size="small"
                                onClick={() => setPage(p => Math.max(1, p - 1))}
                                disabled={page === 1}
                                icon={<ChevronLeft size={16} />}
                            >
                                Previous
                            </Button>
                            <Button
                                variant="secondary"
                                size="small"
                                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                                disabled={page === totalPages}
                                icon={<ChevronRight size={16} />}
                            >
                                Next
                            </Button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default RoomManagement;
