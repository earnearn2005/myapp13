/**
 * index.js - Strict Room Constraints & Load Balancing
 */

const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');
const { createObjectCsvWriter } = require('csv-writer');

const DATA_DIR = './data';
const OUTPUT_FILE = 'output.csv';
const FILES = ['register', 'room', 'student_group', 'subject', 'teach', 'teacher', 'timeslot'];

// Global Database
const db = {};

// Helper: Load CSV
const loadCSV = (filename) => {
    return new Promise((resolve, reject) => {
        const results = [];
        const filePath = path.join(DATA_DIR, `${filename}.csv`);
        if (!fs.existsSync(filePath)) return reject(`File not found: ${filePath}`);
        
        fs.createReadStream(filePath)
            .pipe(csv({ mapHeaders: ({ header }) => header.trim() }))
            .on('data', (data) => results.push(data))
            .on('end', () => resolve(results))
            .on('error', (err) => reject(err));
    });
};

const findTeacherIdByName = (name) => {
    if (!name) return 'T01';
    const teacher = db.teacher.find(t => t.teacher_name && t.teacher_name.includes(name));
    return teacher ? teacher.teacher_id : 'T01';
};

const runScheduler = async () => {
    console.log("🚀 Starting Scheduler (Strict Room Types & Pairing)...");
    
    try {
        for (const file of FILES) db[file] = await loadCSV(file);
    } catch (err) {
        console.error("❌ Error:", err);
        return;
    }

    // Maps
    const timeslotMap = {}; 
    db.timeslot.forEach(ts => timeslotMap[ts.timeslot_id] = { day: ts.day, period: parseInt(ts.period), id: ts.timeslot_id });

    const subjectMap = {};
    db.subject.forEach(s => subjectMap[s.subject_id] = { theory: parseInt(s.theory), practice: parseInt(s.practice) });

    const teacherMap = {}; 
    db.teach.forEach(t => {
        if (!teacherMap[t.subject_id]) teacherMap[t.subject_id] = [];
        teacherMap[t.subject_id].push(t.teacher_id);
    });

    const teacherRoles = {}; 
    db.teacher.forEach(t => teacherRoles[t.teacher_id] = t.role);

    const groupAdvisors = {};
    db.student_group.forEach(g => groupAdvisors[g.group_id] = findTeacherIdByName(g.advisor));

    // Availability Grids
    const availability = { group: {}, teacher: {}, room: {} };
    const groupDailyLoad = {}; 
    const roomUsageCount = {}; // For Room Load Balancing

    const allTimeslots = db.timeslot.map(t => t.timeslot_id);
    
    db.student_group.forEach(g => {
        availability.group[g.group_id] = {};
        groupDailyLoad[g.group_id] = { Mon: 0, Tue: 0, Wed: 0, Thu: 0, Fri: 0 };
        allTimeslots.forEach(tid => availability.group[g.group_id][tid] = true);
    });
    db.teacher.forEach(t => {
        availability.teacher[t.teacher_id] = {};
        allTimeslots.forEach(tid => availability.teacher[t.teacher_id][tid] = true);
    });
    
    // Separate Rooms Strictly
    const theoryRooms = db.room.filter(r => r.room_type === 'Theory').map(r => r.room_id);
    const labRooms = db.room.filter(r => r.room_type !== 'Theory').map(r => r.room_id);
    const allRooms = [...theoryRooms, ...labRooms]; // Only used for Activity fallback if needed
    
    allRooms.forEach(rid => {
        availability.room[rid] = {};
        roomUsageCount[rid] = 0;
        allTimeslots.forEach(tid => availability.room[rid][tid] = true);
    });

    const scheduleOutput = [];
    const book = (gid, tid, sid, teachId, roomId) => {
        if (!availability.group[gid]) return;
        availability.group[gid][tid] = false;
        if (availability.teacher[teachId]) availability.teacher[teachId][tid] = false;
        if (availability.room[roomId]) availability.room[roomId][tid] = false;
        
        const day = timeslotMap[tid].day;
        if(groupDailyLoad[gid][day] !== undefined) groupDailyLoad[gid][day]++;
        if(roomUsageCount[roomId] !== undefined) roomUsageCount[roomId]++;

        scheduleOutput.push({ group_id: gid, timeslot_id: tid, subject_id: sid, teacher_id: teachId, room_id: roomId });
    };

    // --- Hard Constraints (Pre-booking) ---
    // Break (5)
    db.timeslot.filter(ts => parseInt(ts.period) === 5).forEach(ts => {
        const tid = ts.timeslot_id;
        Object.keys(availability.group).forEach(k => availability.group[k][tid] = false);
        Object.keys(availability.teacher).forEach(k => availability.teacher[k][tid] = false);
        Object.keys(availability.room).forEach(k => availability.room[k][tid] = false);
    });
    // Leader (Tue 8)
    db.timeslot.filter(ts => ts.day === 'Tue' && parseInt(ts.period) === 8).forEach(ts => {
        Object.keys(teacherRoles).forEach(tid => {
            if ((teacherRoles[tid] || '').includes('Leader')) {
                if(availability.teacher[tid]) availability.teacher[tid][ts.timeslot_id] = false;
            }
        });
    });
    // Activity (Wed 8-9)
    const actSlots = db.timeslot.filter(ts => ts.day === 'Wed' && [8, 9].includes(parseInt(ts.period))).map(ts => ts.timeslot_id);
    let actSubj = '30000-2001';
    const foundAct = db.subject.find(s => s.subject_name.includes('กิจกรรม'));
    if (foundAct) actSubj = foundAct.subject_id;
    
    Object.keys(availability.group).forEach((gid, idx) => {
        const advisor = groupAdvisors[gid] || 'T01';
        // Activity usually uses Theory room or specific area. Rotating to balance.
        const room = theoryRooms[idx % theoryRooms.length] || allRooms[0];
        actSlots.forEach(tid => book(gid, tid, actSubj, advisor, room));
    });

    // --- Generate Tasks (Combined Logic) ---
    let blocks = [];
    const combinedPool = {};
    const normalTasks = [];

    db.register.forEach(reg => {
        // [Constraint] รหัส 20000 หรือ 30000 เรียนรวม 2 กลุ่ม
        if (reg.subject_id.startsWith('20000') || reg.subject_id.startsWith('30000')) {
            if (!combinedPool[reg.subject_id]) combinedPool[reg.subject_id] = [];
            combinedPool[reg.subject_id].push(reg.group_id);
        } else {
            normalTasks.push({ groups: [reg.group_id], subject_id: reg.subject_id });
        }
    });

    // Process Combined Pool
    Object.keys(combinedPool).forEach(sid => {
        const gs = combinedPool[sid];
        // จับคู่ทีละ 2 กลุ่ม
        for (let i = 0; i < gs.length; i += 2) {
            blocks.push({ groups: gs.slice(i, i + 2), subject_id: sid, type: 'Combined' });
        }
    });
    // Add Normal Tasks
    normalTasks.forEach(t => blocks.push({ ...t, type: 'Normal' }));

    // Add Homeroom
    let hrSubj = 'HOMEROOM';
    const foundHR = db.subject.find(s => s.subject_name.includes('โฮมรูม'));
    if (foundHR) hrSubj = foundHR.subject_id;
    Object.keys(availability.group).forEach(gid => blocks.push({ groups: [gid], subject_id: hrSubj, type: 'Homeroom' }));

    // --- Process Blocks to Schedulable Units ---
    let schedulable = [];
    blocks.forEach(block => {
        const sid = block.subject_id;
        if (sid === actSubj) return;
        
        // Homeroom = Theory Room
        if (block.type === 'Homeroom') {
            schedulable.push({ 
                groups: block.groups, subject_id: sid, duration: 1, 
                room_type: 'Theory', teachers: [groupAdvisors[block.groups[0]]], count: 1 
            });
            return;
        }

        const info = subjectMap[sid];
        const teachers = teacherMap[sid] || [];
        if (!info || !teachers.length) return;

        // [Constraint] Theory -> Theory Room ONLY
        if (info.theory > 0) {
            schedulable.push({ 
                groups: block.groups, subject_id: sid, duration: 1, count: info.theory, 
                room_type: 'Theory', teachers 
            });
        }
        
        // [Constraint] Practice -> Lab Room ONLY (NO Theory Room)
        if (info.practice > 0) {
            if (info.practice > 4) {
                // Split large practice blocks
                schedulable.push({ groups: block.groups, subject_id: sid, duration: Math.ceil(info.practice/2), count: 1, room_type: 'Lab', teachers });
                schedulable.push({ groups: block.groups, subject_id: sid, duration: Math.floor(info.practice/2), count: 1, room_type: 'Lab', teachers });
            } else {
                schedulable.push({ groups: block.groups, subject_id: sid, duration: info.practice, count: 1, room_type: 'Lab', teachers });
            }
        }
    });
    
    // Priority: Practice First (Harder to fit)
    schedulable.sort((a, b) => b.duration - a.duration);

    // --- Scheduler Engine ---
    const findSlot = (block) => {
        const { duration, room_type, groups, teachers } = block;
        
        // ** STRICT ROOM SELECTION **
        // ถ้าเป็น Theory ให้ใช้แค่ theoryRooms เท่านั้น
        // ถ้าเป็น Practice (Lab) ให้ใช้แค่ labRooms เท่านั้น (ห้ามปน)
        let candidateRooms = [];
        if (room_type === 'Theory') {
            candidateRooms = [...theoryRooms];
        } else {
            candidateRooms = [...labRooms];
        }

        // ** ROOM LOAD BALANCING **
        // เรียงห้องตามจำนวนครั้งที่ถูกใช้ (น้อย -> มาก) เพื่อกระจายห้อง
        candidateRooms.sort((a, b) => roomUsageCount[a] - roomUsageCount[b]);

        const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
        // Sort days by group load to balance weekly schedule
        days.sort((a, b) => {
            const loadA = groups.reduce((sum, g) => sum + groupDailyLoad[g][a], 0);
            const loadB = groups.reduce((sum, g) => sum + groupDailyLoad[g][b], 0);
            return loadA - loadB;
        });

        // Phase 1: Try periods 1-10
        for (const day of days) {
            if (Math.max(...groups.map(g => groupDailyLoad[g][day])) + duration > 10) continue;
            const slots = db.timeslot.filter(ts => ts.day === day && parseInt(ts.period) <= 10)
                                     .sort((a,b) => parseInt(a.period) - parseInt(b.period))
                                     .map(ts => ts.timeslot_id);
            const res = checkWindow(slots, duration, groups, teachers, candidateRooms);
            if (res) return res;
        }

        // Phase 2: Try periods 1-12 (Overflow)
        for (const day of days) {
            const slots = db.timeslot.filter(ts => ts.day === day && parseInt(ts.period) <= 12)
                                     .sort((a,b) => parseInt(a.period) - parseInt(b.period))
                                     .map(ts => ts.timeslot_id);
            const res = checkWindow(slots, duration, groups, teachers, candidateRooms);
            if (res) return res;
        }
        return null;
    };

    const checkWindow = (slots, duration, groups, teachers, candidateRooms) => {
        for (let i = 0; i <= slots.length - duration; i++) {
            const window = slots.slice(i, i+duration);
            
            // Constraint: Break time
            if (window.some(w => timeslotMap[w].period === 5)) continue;
            
            // Constraint: Group availability
            if (!groups.every(g => window.every(w => availability.group[g][w]))) continue;
            
            // Constraint: Teacher availability
            const validTeacher = teachers.find(t => window.every(w => availability.teacher[t] && availability.teacher[t][w]));
            if (!validTeacher) continue;
            
            // Constraint: Room availability (Strict Type + Balanced)
            const validRoom = candidateRooms.find(r => window.every(w => availability.room[r] && availability.room[r][w]));
            if (!validRoom) continue;
            
            return { window, teacherId: validTeacher, roomId: validRoom };
        }
        return null;
    };

    console.log(`🧩 Scheduling ${schedulable.length} blocks...`);
    schedulable.forEach(block => {
        for(let c=0; c<(block.count||1); c++) {
            const res = findSlot(block);
            if(res) {
                res.window.forEach(w => block.groups.forEach(g => book(g, w, block.subject_id, res.teacherId, res.roomId)));
            } else {
                console.warn(`⚠️ FAILED: ${block.subject_id} (${block.duration}hrs)`);
            }
        }
    });

    const csvWriter = createObjectCsvWriter({
        path: OUTPUT_FILE,
        header: ['group_id', 'timeslot_id', 'subject_id', 'teacher_id', 'room_id'].map(h => ({id:h, title:h}))
    });
    await csvWriter.writeRecords(scheduleOutput);
    console.log(`✅ Schedule Generated! (Strict Rules: 20000/30000 Paired, Theory/Practice Rooms Separated)`);
};

runScheduler();