//จำลอง
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');

// เชื่อมต่อฐานข้อมูล
const db = new sqlite3.Database('./database.sqlite');

db.serialize(() => {
    // 1. สร้างตาราง users
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE,
        password TEXT
    )`);

    // 2. เพิ่ม User เริ่มต้น (Admin)
    const password = 'password123';
    const saltRounds = 10;

    // เริ่มการเข้ารหัสรหัสผ่าน
    bcrypt.hash(password, saltRounds, (err, hash) => {
        if (err) {
            console.error("Error hashing password:", err);
            return;
        }
        
        // เตรียมคำสั่ง SQL
        const stmt = db.prepare("INSERT OR IGNORE INTO users (username, password) VALUES (?, ?)");
        
        // รันคำสั่ง SQL
        stmt.run("admin", hash, (err) => {
            if (err) {
                console.error("Error inserting user:", err.message);
            } else {
                console.log("✅ Database initialized! User 'admin' created.");
            }
            
            // *** สำคัญ: ปิดฐานข้อมูลตรงนี้ หลังจากทำงานเสร็จจริง ๆ ***
            stmt.finalize();
            db.close(); 
        });
    });
});