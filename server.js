require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const bodyParser = require("body-parser");
const path = require("path");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const MongoStore = require("connect-mongo");

// --- MODELS ---
const User = require("./models/User");
const Patient = require("./models/Patient");
const Appointment = require("./models/Appointment");
const Prescription = require("./models/Prescription");

const app = express();

// --- VIEW ENGINE ---
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// --- MIDDLEWARE ---
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));

// --- SESSION STORAGE ---
app.use(
  session({
    secret: process.env.SESSION_SECRET || "hms_ultra_secure_key_2026",
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({ mongoUrl: process.env.MONGO_URI }),
    cookie: { maxAge: 1000 * 60 * 60 * 24 }, // 24 Hours
  }),
);

// --- DB CONNECTION ---
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("🏥 HMS Database Connected Successfully"))
  .catch((err) => console.error("❌ DB Connection Error:", err));

// --- AUTH MIDDLEWARE ---
const isAuth = (req, res, next) => {
  if (req.session.user) return next();
  res.redirect("/");
};

// --- ROUTES ---

// 1. DASHBOARD & GATEWAY
app.get("/", async (req, res) => {
  if (!req.session.user) return res.render("auth-gateway");

  try {
    const currentUser = req.session.user;

    // ROLE: PATIENT PORTAL
    if (currentUser.role === "patient") {
      // Fix: Link by Email, not just Name
      const patientData = await Patient.findOne({
        email: currentUser.email.toLowerCase(),
      });

      if (!patientData) {
        return res.render("patient-details", {
          patient: null,
          prescriptions: [],
          appointments: [],
          user: currentUser,
        });
      }

      const prescriptions = await Prescription.find({
        patientId: patientData._id,
      }).sort({ createdAt: -1 });
      const appointments = await Appointment.find({
        patientId: patientData._id,
      }).sort({ date: -1 });
      return res.render("patient-details", {
        patient: patientData,
        prescriptions,
        appointments,
        user: currentUser,
      });
    }

    // ROLE: DOCTOR / RECEPTION
    let allUsers = [];
    let doctorsList = [];
    if (currentUser.role === "reception") {
      allUsers = await User.find({}).sort({ role: 1 });
      doctorsList = await User.find({ role: "doctor" });
    }

    let searchQuery = {};
    if (req.query.search) {
      searchQuery = {
        $or: [
          { name: { $regex: req.query.search, $options: "i" } },
          { email: { $regex: req.query.search, $options: "i" } },
        ],
      };
    }

    const patients = await Patient.find(searchQuery).sort({ createdAt: -1 });
    const appointments = await Appointment.find({
      date: { $gte: new Date().setHours(0, 0, 0, 0) },
    }).sort({ status: 1, time: 1 });

    res.render("index", {
      patients,
      appointments,
      allUsers,
      doctorsList,
      searchTerm: req.query.search || "",
      user: currentUser,
    });
  } catch (err) {
    res.status(500).send("Server Error: " + err.message);
  }
});

// 2. AUTHENTICATION (Login/Register)
app.post("/register", async (req, res) => {
  const { name, email, password, role } = req.body;
  try {
    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = new User({
      name: role === "doctor" ? name.replace(/^Dr\.\s*/i, "") : name,
      email: email.toLowerCase(),
      password: hashedPassword,
      role,
    });
    await newUser.save();
    res.redirect("/login");
  } catch (err) {
    res.status(400).send("Registration Failed: " + err.message);
  }
});

app.post("/login", async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email: email.toLowerCase() });
  if (user && (await bcrypt.compare(password, user.password))) {
    req.session.user = {
      id: user._id,
      name: user.name,
      role: user.role,
      email: user.email,
    };
    return res.redirect("/");
  }
  res.status(401).send("Invalid Credentials");
});

app.get("/logout", (req, res) => req.session.destroy(() => res.redirect("/")));

// 3. PATIENT & APPOINTMENT MGMT
app.post("/add-patient", isAuth, async (req, res) => {
  if (req.session.user.role !== "reception")
    return res.status(403).send("Forbidden");
  try {
    const patientData = req.body;
    patientData.email = patientData.email.toLowerCase();
    const newPatient = new Patient(patientData);
    await newPatient.save();
    res.redirect("/");
  } catch (err) {
    res.status(400).send("Error adding patient: " + err.message);
  }
});

app.post("/book-appointment", isAuth, async (req, res) => {
  try {
    const { patientId, doctorName, date, time, reason } = req.body;
    const patient = await Patient.findById(patientId);
    const newAppt = new Appointment({
      patientId,
      patientName: patient.name,
      doctorName,
      date,
      time,
      reason,
    });
    await newAppt.save();
    res.redirect("/");
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post("/complete-appointment/:id", isAuth, async (req, res) => {
  const appt = await Appointment.findById(req.params.id);
  appt.status = appt.status === "completed" ? "active" : "completed";
  await appt.save();
  res.redirect("/");
});

// 4. CLINICAL ACTIONS
app.get("/patient/:id", isAuth, async (req, res) => {
  const patient = await Patient.findById(req.params.id);
  const prescriptions = await Prescription.find({
    patientId: req.params.id,
  }).sort({ createdAt: -1 });
  const appointments = await Appointment.find({
    patientId: req.params.id,
  }).sort({ date: -1 });
  res.render("patient-details", {
    patient,
    prescriptions,
    appointments,
    user: req.session.user,
  });
});

app.post("/add-prescription/:id", isAuth, async (req, res) => {
  if (req.session.user.role !== "doctor")
    return res.status(403).send("Doctors only");
  const newPres = new Prescription({
    patientId: req.params.id,
    doctorName: req.session.user.name,
    medications: req.body.medications,
    instructions: req.body.instructions,
  });
  await newPres.save();
  res.redirect(`/patient/${req.params.id}`);
});

// 5. USER ADMIN (Reception Only)
app.post("/delete-user/:id", isAuth, async (req, res) => {
  if (
    req.session.user.role === "reception" &&
    req.params.id !== req.session.user.id
  ) {
    await User.findByIdAndDelete(req.params.id);
  }
  res.redirect("/");
});

app.get("/login", (req, res) => res.render("login"));
app.get("/register", (req, res) => res.render("register"));

// --- START ---
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 HMS Server: http://localhost:${PORT}`));
