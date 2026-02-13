const express = require('express');
const session = require('express-session');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');
const fs = require('fs');
const csv = require('csv-parser');
const path = require('path');

const app = express();
const PORT = 3000;
const DB_PATH = './database.sqlite';
const OUTPUT_FILE = 'output.csv';

// Define paths
const FILES = {
    timeslot: './data/timeslot.csv',
    teacher: './data/teacher.csv',
    subject: './data/subject.csv',
    group: './data/student_group.csv',
    room: './data/room.csv'
};

app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));
app.use(session({ secret: 'my-secret', resave: false, saveUninitialized: true }));

const db = new sqlite3.Database(DB_PATH);

const loadCSV = (filePath) => {
    return new Promise((resolve) => {
        const results = [];
        if (!fs.existsSync(filePath)) return resolve([]);
        fs.createReadStream(filePath)
            .pipe(csv())
            .on('data', (data) => {
                const cleanData = {};
                Object.keys(data).forEach(key => {
                    cleanData[key.trim()] = data[key].trim();
                });
                results.push(cleanData);
            })
            .on('end', () => resolve(results))
            .on('error', () => resolve([]));
    });
};

const requireLogin = (req, res, next) => (req.session.loggedin ? next() : res.redirect('/login'));

app.get('/login', (req, res) => res.render('login', { error: null }));
app.post('/login', (req, res) => {
    const { username, password } = req.body;
    db.get("SELECT * FROM users WHERE username = ?", [username], async (err, user) => {
        if (user && await bcrypt.compare(password, user.password)) {
            req.session.loggedin = true;
            req.session.username = user.username;
            res.redirect('/');
        } else {
            res.render('login', { error: "Login failed" });
        }
    });
});
app.get('/logout', (req, res) => { req.session.destroy(); res.redirect('/login'); });

app.get('/', requireLogin, async (req, res) => {
    try {
        const schedule = await loadCSV(OUTPUT_FILE);
        const timeslots = await loadCSV(FILES.timeslot);
        const teachers = await loadCSV(FILES.teacher);
        const subjects = await loadCSV(FILES.subject);
        const groups = await loadCSV(FILES.group);
        const rooms = await loadCSV(FILES.room);

        // Prepare Maps
        const tsMap = {};
        timeslots.forEach(t => tsMap[t.timeslot_id] = { day: t.day, period: parseInt(t.period), time: `${t.start}-${t.end}` });
        
        const teacherMap = {}; 
        teachers.forEach(t => teacherMap[t.teacher_id] = t.teacher_name);
        
        // --- ส่วนสำคัญที่เพิ่มมาใหม่ (Subject Details) ---
        const subjectDetails = {}; 
        subjects.forEach(s => {
            subjectDetails[s.subject_id] = {
                name: s.subject_name,
                theory: parseInt(s.theory || 0),
                practice: parseInt(s.practice || 0),
                credit: parseInt(s.credit || 0)
            };
        });

        // --- ส่วนสำคัญที่เพิ่มมาใหม่ (Group Details) ---
        const groupDetails = {};
        groups.forEach(g => {
            groupDetails[g.group_id] = {
                name: g.group_name,
                advisor: g.advisor
            };
        });

        const roomMap = {}; 
        rooms.forEach(r => roomMap[r.room_id] = r.room_name);

        const dropdowns = {
            group: groups.map(g => g.group_id).sort(),
            teacher: teachers.map(t => t.teacher_id).sort(),
            room: rooms.map(r => r.room_id).sort()
        };

        res.render('index', {
            user: req.session.username,
            scheduleData: JSON.stringify(schedule),
            tsMap: JSON.stringify(tsMap),
            teacherMap: JSON.stringify(teacherMap),
            // ส่งตัวแปรที่ขาดหายไป
            subjectDetails: JSON.stringify(subjectDetails), 
            groupDetails: JSON.stringify(groupDetails),     
            roomMap: JSON.stringify(roomMap),
            dropdowns
        });
    } catch (err) {
        console.error(err);
        res.status(500).send("Server Error: " + err.message);
    }
});

app.listen(PORT, () => console.log(`Running on http://localhost:${PORT}`));