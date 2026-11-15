import { Request, Response } from 'express';
import { prisma } from '../../services/prisma.service';
import { checkInvoiceRange } from '../promocodes/promo.util';
import { BillingService } from '../../services/billing.service';
import { logger } from '../../utils/logger';
import { emitToRoom, broadcast } from '../../websocket/socket';
import { AuditService } from '../../services/audit.service';
import { ReceiptService } from '../../services/receipt.service';
import { buildDateRange } from '../../utils/date-range';

export const listSessions = async (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 20;
    const { startDate, endDate, status, roomId } = req.query;

    const where: any = {};
    const range = buildDateRange(startDate, endDate);
    if (range) where.startTime = range;
    if (typeof status === 'string' && status) where.status = status;
    if (typeof roomId === 'string' && roomId) where.roomId = roomId;

    try {
        const [sessions, total] = await Promise.all([
            prisma.session.findMany({
                where,
                orderBy: { startTime: 'desc' },
                skip: (page - 1) * pageSize,
                take: pageSize,
                include: {
                    room: { select: { id: true, name: true } },
                    sessionCharge: true,
                    openedShift: { include: { staff: { select: { username: true } } } },
                },
            }),
            prisma.session.count({ where }),
        ]);

        const sessionIds = sessions.map(s => s.id);
        const payments = await prisma.payment.findMany({
            where: { referenceType: 'session', referenceId: { in: sessionIds } },
            include: { mode: true },
        });

        const paymentsBySession = payments.reduce((acc: Record<string, any[]>, p) => {
            if (!acc[p.referenceId]) acc[p.referenceId] = [];
            acc[p.referenceId].push(p);
            return acc;
        }, {});

        const data = sessions.map((s: any) => ({
            ...s,
            staffUsername: s.openedShift?.staff?.username ?? null,
            payments: paymentsBySession[s.id] ?? [],
        }));

        res.json({ data, total, page, pageSize, totalPages: Math.ceil(total / pageSize) });
    } catch (error) {
        logger.error(error, 'Error listing sessions');
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const getSession = async (req: Request, res: Response) => {
    const id = req.params.id as string;
    try {
        const session = await prisma.session.findUnique({
            where: { id },
            include: {
                room: true,
                orders: {
                    include: {
                        items: { include: { product: { select: { id: true, name: true, price: true } } } },
                        orderCharge: true,
                    },
                },
            },
        });
        if (!session) return res.status(404).json({ error: 'Session not found' });

        const billing = await BillingService.computeSessionCharge(id, new Date());

        res.json({ session, billing });
    } catch (error) {
        logger.error(error, 'Error fetching session');
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const startSession = async (req: any, res: Response) => {
    const { roomId, openedShiftId } = req.body;
    const openedById = req.user.userId;

    try {
        // Check if room is already occupied
        const activeSession = await prisma.session.findFirst({
            where: { roomId, status: 'active' },
        });

        if (activeSession) {
            return res.status(400).json({ error: 'Room is already occupied' });
        }

        // Start session and update room status in a transaction
        const session = await prisma.$transaction(async (tx) => {
            const s = await tx.session.create({
                data: {
                    roomId,
                    openedShiftId,
                    openedById,
                    status: 'active',
                },
            });

            await tx.room.update({
                where: { id: roomId },
                data: { status: 'occupied' },
            });

            return s;
        });

        // Realtime & Audit
        broadcast('room.state_updated', { roomId, status: 'occupied' });
        broadcast('session.started', session);
        await AuditService.log('Session', session.id, 'START', openedById, null, session);

        res.status(201).json(session);
    } catch (error) {
        logger.error(error, 'Error starting session');
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const endSession = async (req: any, res: Response) => {
    const id = req.params.id as string;
    const { closedShiftId, promoCode, tip } = req.body;
    const closedById = req.user.userId;
    const endTime = new Date();

    try {
        const session = await prisma.session.findUnique({
            where: { id },
            include: {
                room: true,
                orders: {
                    include: { orderCharge: true },
                },
            },
        });

        if (!session || session.status !== 'active') {
            return res.status(404).json({ error: 'Active session not found' });
        }

        let discountAmount = 0;
        if (promoCode) {
            const promo = await prisma.promoCode.findUnique({ where: { code: promoCode } });
            if (promo && promo.active && (promo.usageLimit === null || promo.usageLimit > 0) && (!promo.expiry || promo.expiry > new Date())) {
                const durationMs = endTime.getTime() - session.startTime.getTime();
                let totalPausedMs = (session as any).totalPausedMs || 0;
                if ((session as any).isPaused && (session as any).lastPausedAt) {
                    totalPausedMs += endTime.getTime() - new Date((session as any).lastPausedAt).getTime();
                }
                const billableMs = Math.max(0, durationMs - totalPausedMs);
                const billableMinutes = Math.max(Math.ceil(billableMs / 60000), session.room.minMinutes);

                const roomAmount = (billableMinutes / 60) * session.room.pricePerHour;
                const ordersAmount = session.orders.reduce((sum, order) => {
                    const oc = order.orderCharge;
                    return sum + ((oc?.itemsTotal || 0) - (oc?.discount || 0));
                }, 0);

                // Determine base for discount based on applyTo
                const applyTo = (promo as any).applyTo ?? 'both';
                const base =
                    applyTo === 'room' ? roomAmount :
                        applyTo === 'orders' ? ordersAmount :
                            roomAmount + ordersAmount; // 'both'

                const rangeError = checkInvoiceRange(promo as any, base);
                if (rangeError) return res.status(400).json({ error: rangeError });

                if (promo.type === 'percent') {
                    discountAmount = (base * promo.value) / 100;
                } else {
                    discountAmount = Math.min(promo.value, base); // fixed — cap at base
                }
            }
        }

        const charges = await BillingService.computeSessionCharge(id, endTime, discountAmount, tip || 0);

        const closedSession = await prisma.$transaction(async (tx) => {
            const s = await tx.session.update({
                where: { id },
                data: { endTime, closedShiftId, closedById, status: 'closed' },
            });

            await tx.sessionCharge.create({
                data: { sessionId: id, shiftId: closedShiftId, ...charges, promoCode: promoCode || null } as any,
            });

            await tx.room.update({
                where: { id: session.roomId },
                data: { status: 'available' },
            });

            await tx.shiftStats.update({
                where: { shiftId: closedShiftId },
                data: {
                    sessionsRevenue: { increment: charges.roomAmount },
                    ordersRevenue: { increment: charges.ordersAmount },
                    totalRevenue: { increment: (charges.finalTotal - charges.tip) },
                    tipsTotal: { increment: charges.tip },
                },
            });

            // ── Owner Wallet Deduction ─────────────────────────────────────
            // If an owner-type order exists for this session, deduct the full
            // session room amount from the owner's wallet (allows negative balance
            // for post-paid / credit tab scenarios).
            const ownerOrder = session.orders.find(o => o.type === 'owner' && o.ownerUserId);
            if (ownerOrder?.ownerUserId) {
                const deductAmount = charges.finalTotal;
                if (deductAmount > 0) {
                    await tx.user.update({
                        where: { id: ownerOrder.ownerUserId },
                        data: { walletBalance: { decrement: deductAmount } },
                    });
                    await tx.walletTransaction.create({
                        data: {
                            userId: ownerOrder.ownerUserId,
                            amount: -deductAmount,
                            note: `Room charge: ${session.room.name} (session ${id.slice(0, 8)})`,
                            shiftId: closedShiftId,
                        },
                    });

                    // Record as a payment to match revenue in ShiftStats
                    await tx.payment.create({
                        data: {
                            modeId: 'WALLET',
                            amount: deductAmount,
                            referenceType: 'session',
                            referenceId: id,
                            shiftId: closedShiftId,
                        }
                    });

                    // Track wallet payment in stats
                    await tx.shiftStats.update({
                        where: { shiftId: closedShiftId },
                        data: { paymentsWallet: { increment: deductAmount } },
                    });
                    // Approve the owner order to mark it as settled
                    await tx.order.update({
                        where: { id: ownerOrder.id },
                        data: { status: 'approved' },
                    });
                }
            }

            if (promoCode) {
                const p = await tx.promoCode.findUnique({ where: { code: promoCode } });
                if (p && p.usageLimit !== null) {
                    await tx.promoCode.update({
                        where: { code: promoCode },
                        data: { usageLimit: { decrement: 1 } },
                    });
                }
            }

            return s;
        });

        // Realtime, Audit & Receipt
        broadcast('room.state_updated', { roomId: session.roomId, status: 'available' });
        broadcast('session.ended', { sessionId: id, charges });
        await AuditService.log('Session', id, 'END', closedById, session, closedSession);
        await ReceiptService.createSnapshot('session', id);

        res.json(closedSession);
    } catch (error) {
        logger.error(error, 'Error ending session');
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const pauseSession = async (req: any, res: Response) => {
    const id = req.params.id as string;
    const userId = req.user.userId;

    try {
        const session = await prisma.session.findUnique({ where: { id } });
        if (!session || session.status !== 'active') {
            return res.status(404).json({ error: 'Active session not found' });
        }
        if ((session as any).isPaused) {
            return res.status(400).json({ error: 'Session is already paused' });
        }

        const updated = await prisma.session.update({
            where: { id },
            data: {
                isPaused: true,
                lastPausedAt: new Date(),
            } as any,
        });

        await AuditService.log('Session', id, 'PAUSE', userId, session, updated);
        broadcast('session.updated', updated);
        broadcast('room.state_updated', { roomId: session.roomId, status: 'paused', isPaused: true });

        res.json(updated);
    } catch (error) {
        logger.error(error, 'Error pausing session');
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const resumeSession = async (req: any, res: Response) => {
    const id = req.params.id as string;
    const userId = req.user.userId;

    try {
        const session = await prisma.session.findUnique({ where: { id } });
        if (!session || session.status !== 'active') {
            return res.status(404).json({ error: 'Active session not found' });
        }
        if (!(session as any).isPaused || !(session as any).lastPausedAt) {
            return res.status(400).json({ error: 'Session is not paused' });
        }

        const pausedDurationMs = new Date().getTime() - (session as any).lastPausedAt.getTime();

        const updated = await prisma.session.update({
            where: { id },
            data: {
                isPaused: false,
                lastPausedAt: null,
                totalPausedMs: { increment: pausedDurationMs },
            } as any,
        });

        await AuditService.log('Session', id, 'RESUME', userId, session, updated);
        broadcast('session.updated', updated);
        broadcast('room.state_updated', { roomId: session.roomId, status: 'occupied', isPaused: false });

        res.json(updated);
    } catch (error) {
        logger.error(error, 'Error resuming session');
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const updateSession = async (req: any, res: Response) => {
    const id = req.params.id as string;
    const { startTime, endTime, status } = req.body;
    const userId = req.user.userId;

    try {
        const session = await prisma.session.findUnique({ where: { id } });
        if (!session) return res.status(404).json({ error: 'Session not found' });

        const updated = await prisma.session.update({
            where: { id },
            data: {
                startTime: startTime ? new Date(startTime) : undefined,
                endTime: endTime ? new Date(endTime) : undefined,
                status: status || undefined,
                isPaused: req.body.isPaused !== undefined ? req.body.isPaused : undefined,
                totalPausedMinutes: req.body.totalPausedMinutes !== undefined ? req.body.totalPausedMinutes : undefined,
            } as any,
        });

        await AuditService.log('Session', id, 'UPDATE', userId, session, updated);
        broadcast('session.updated', updated);

        res.json(updated);
    } catch (error) {
        logger.error(error, 'Error updating session');
        res.status(500).json({ error: 'Internal server error' });
    }
};

/**
 * POST /api/sessions/:id/checkout
 * Body: { payments: [{ modeId: string, amount: number }], shiftId: string }
 * Records multiple payments for a session (split payment support).
 */
export const checkoutSession = async (req: any, res: Response) => {
    const id = req.params.id as string;
    const { payments, shiftId } = req.body;

    if (!Array.isArray(payments) || payments.length === 0) {
        return res.status(400).json({ error: 'payments must be a non-empty array of { modeId, amount }' });
    }

    try {
        const session = await prisma.session.findUnique({
            where: { id },
            include: { sessionCharge: true },
        });
        if (!session) return res.status(404).json({ error: 'Session not found' });
        if (!session.sessionCharge) return res.status(400).json({ error: 'Session has not been charged yet – end the session first' });

        const resolvedShiftId = shiftId || session.closedShiftId || session.openedShiftId;

        // Fetch all needed payment modes in one query before entering the transaction
        const modeIds = [...new Set(payments.map((p: any) => p.modeId))];
        const paymentModes = await prisma.paymentMode.findMany({ where: { id: { in: modeIds } } });
        const modeMap = new Map(paymentModes.map(m => [m.id, m.name.toUpperCase()]));
        for (const p of payments) {
            if (!modeMap.has(p.modeId)) throw new Error(`Payment mode ${p.modeId} not found`);
        }

        const createdPayments = await prisma.$transaction(async (tx) => {
            const result = [];
            for (const p of payments) {
                const { modeId, amount } = p;

                const created = await tx.payment.create({
                    data: {
                        modeId,
                        amount,
                        referenceType: 'session',
                        referenceId: id,
                        shiftId: resolvedShiftId,
                    },
                });
                result.push(created);

                const modeName = modeMap.get(modeId)!;
                const updateData: any = {};
                if (modeName === 'CASH') updateData.paymentsCash = { increment: amount };
                else if (modeName === 'WALLET') updateData.paymentsWallet = { increment: amount };
                else updateData.paymentsCard = { increment: amount }; // INSTAPAY, CARD, etc.

                if (Object.keys(updateData).length > 0) {
                    await tx.shiftStats.update({
                        where: { shiftId: resolvedShiftId },
                        data: updateData,
                    });
                }
            }
            return result;
        });

        res.status(201).json(createdPayments);
    } catch (error) {
        logger.error(error, 'Error processing session checkout');
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const cancelSession = async (req: any, res: Response) => {
    const id = req.params.id as string;
    const userId = req.user.userId;

    try {
        const session = await prisma.session.findUnique({
            where: { id },
            include: {
                sessionCharge: true,
                orders: { include: { orderCharge: true } }
            }
        });

        if (!session) return res.status(404).json({ error: 'Session not found' });
        if (session.status === 'cancelled') return res.status(400).json({ error: 'Session already cancelled' });

        const result = await prisma.$transaction(async (tx) => {
            // 1. If closed, revert ShiftStats and Wallet
            if (session.status === 'closed' && session.sessionCharge) {
                const charge = session.sessionCharge;
                const shiftId = session.closedShiftId!;

                // Revert ShiftStats Revenue
                await tx.shiftStats.update({
                    where: { shiftId },
                    data: {
                        sessionsRevenue: { decrement: charge.roomAmount },
                        ordersRevenue: { decrement: charge.ordersAmount },
                        totalRevenue: { decrement: (charge.finalTotal - charge.tip) },
                        tipsTotal: { decrement: charge.tip },
                    },
                });

                // Revert Owner Wallet if applicable
                const ownerOrder = session.orders.find(o => o.type === 'owner' && o.ownerUserId);
                if (ownerOrder?.ownerUserId) {
                    await tx.user.update({
                        where: { id: ownerOrder.ownerUserId },
                        data: { walletBalance: { increment: charge.finalTotal } },
                    });
                    await tx.walletTransaction.create({
                        data: {
                            userId: ownerOrder.ownerUserId,
                            amount: charge.finalTotal,
                            note: `CANCELLATION Reversal: #${session.id.slice(0, 8)}`,
                            shiftId: shiftId,
                        } as any,
                    });

                }

                // 2. Revert ALL Payments for this session and update ShiftStats
                const payments = await tx.payment.findMany({
                    where: { referenceType: 'session', referenceId: id },
                    include: { mode: true }
                });

                for (const p of payments) {
                    const modeName = p.mode.name.toUpperCase();
                    const updateData: any = {};
                    if (modeName === 'CASH') updateData.paymentsCash = { decrement: p.amount };
                    else if (modeName === 'WALLET') updateData.paymentsWallet = { decrement: p.amount };
                    else updateData.paymentsCard = { decrement: p.amount };

                    if (Object.keys(updateData).length > 0) {
                        await tx.shiftStats.update({
                            where: { shiftId },
                            data: updateData,
                        });
                    }
                    await tx.payment.delete({ where: { id: p.id } });
                }

                await tx.sessionCharge.delete({ where: { sessionId: id } });
            }

            // 2. Free the room only if no other session is still running in it
            //    (cancelling an old closed session must not free an occupied room).
            const otherActive = await tx.session.count({
                where: { roomId: session.roomId, status: 'active', id: { not: id } },
            });
            if (otherActive === 0) {
                await tx.room.update({
                    where: { id: session.roomId },
                    data: { status: 'available' },
                });
            }

            // 3. Update session status
            return await tx.session.update({
                where: { id },
                data: { status: 'cancelled' },
            });
        });

        await AuditService.log('Session', id, 'CANCEL', userId, session, result);
        broadcast('session.cancelled', result);
        const roomNow = await prisma.room.findUnique({ where: { id: session.roomId }, select: { status: true } });
        broadcast('room.state_updated', { roomId: session.roomId, status: roomNow?.status ?? 'available' });

        res.json(result);
    } catch (error) {
        logger.error(error, 'Error cancelling session');
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const updateSessionDiscount = async (req: any, res: Response) => {
    const id = req.params.id as string;
    const { promoCode } = req.body;
    const userId = req.user.userId;

    try {
        const session = await prisma.session.findUnique({
            where: { id },
            include: {
                sessionCharge: true,
                orders: { include: { orderCharge: true } },
            },
        });

        if (!session || session.status !== 'closed' || !session.sessionCharge) {
            return res.status(404).json({ error: 'Charged session not found' });
        }

        // Validate promo code
        const promo = await prisma.promoCode.findUnique({ where: { code: promoCode } });
        if (!promo || !promo.active || (promo.usageLimit !== null && promo.usageLimit <= 0) || (promo.expiry && promo.expiry <= new Date())) {
            return res.status(400).json({ error: 'Invalid or expired promo code' });
        }

        const oldCharge = session.sessionCharge;
        const shiftId = session.closedShiftId!;
        const endTime = session.endTime!;

        // Compute discount using gross amounts already stored on the charge
        const roomAmount = oldCharge.roomAmount;
        const ordersAmount = oldCharge.ordersAmount;
        const applyTo = (promo as any).applyTo ?? 'both';
        const base = applyTo === 'room' ? roomAmount : applyTo === 'orders' ? ordersAmount : roomAmount + ordersAmount;
        const rangeError = checkInvoiceRange(promo as any, base);
        if (rangeError) return res.status(400).json({ error: rangeError });
        const discountAmount = promo.type === 'percent' ? (base * promo.value) / 100 : Math.min(promo.value, base);

        const newCharges = await BillingService.computeSessionCharge(id, endTime, discountAmount, oldCharge.tip);

        const result = await prisma.$transaction(async (tx) => {
            // Update SessionCharge
            await tx.sessionCharge.update({
                where: { sessionId: id },
                data: {
                    discount: newCharges.discount,
                    serviceFee: newCharges.serviceFee,
                    tax: newCharges.tax,
                    finalTotal: newCharges.finalTotal,
                    promoCode,
                } as any,
            });

            // Decrement promo usage limit if applicable
            if (promo.usageLimit !== null) {
                await tx.promoCode.update({
                    where: { code: promoCode },
                    data: { usageLimit: { decrement: 1 } },
                });
            }

            // Adjust ShiftStats Revenue
            const diffRevenue = (newCharges.finalTotal - newCharges.tip) - (oldCharge.finalTotal - oldCharge.tip);
            if (diffRevenue !== 0) {
                await tx.shiftStats.update({
                    where: { shiftId },
                    data: { totalRevenue: { increment: diffRevenue } },
                });
            }

            // If owner session, adjust wallet
            const ownerOrder = session.orders.find(o => o.type === 'owner' && o.ownerUserId);
            if (ownerOrder?.ownerUserId) {
                const diffFinal = newCharges.finalTotal - oldCharge.finalTotal;
                if (diffFinal !== 0) {
                    await tx.user.update({
                        where: { id: ownerOrder.ownerUserId },
                        data: { walletBalance: { decrement: diffFinal } },
                    });
                    await tx.walletTransaction.create({
                        data: {
                            userId: ownerOrder.ownerUserId,
                            amount: -diffFinal,
                            note: `PROMO Discount (${promoCode}): #${session.id.slice(0, 8)}`,
                            shiftId,
                        } as any,
                    });

                    const walletMode = await tx.paymentMode.findFirst({
                        where: { name: { equals: 'Wallet', mode: 'insensitive' } },
                    });
                    const payment = await tx.payment.findFirst({
                        where: { referenceType: 'session', referenceId: id, modeId: walletMode?.id || 'none' },
                    });
                    if (payment) {
                        await tx.payment.update({
                            where: { id: payment.id },
                            data: { amount: newCharges.finalTotal },
                        });
                        await tx.shiftStats.update({
                            where: { shiftId },
                            data: { paymentsWallet: { increment: diffFinal } },
                        });
                    }
                }
            }

            return newCharges;
        });

        await AuditService.log('Session', id, 'UPDATE_DISCOUNT', userId, oldCharge, result);
        await ReceiptService.createSnapshot('session', id);
        res.json(result);
    } catch (error) {
        logger.error(error, 'Error updating session discount');
        res.status(500).json({ error: 'Internal server error' });
    }
};
