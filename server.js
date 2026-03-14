require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const bodyParser = require("body-parser");
const path = require("path");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const MongoStore = require("connect-mongo").default;

const app = express();

// --- MODELS ---
const User = require("./models/User");
const Patient = require("./models/Patient");
const Appointment = require("./models/Appointment");
const Prescription = require("./models/Prescription");

// --- DB CONNECTION ---
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("🏥 HMS Database Connected"))
  .catch((err) => console.error("❌ DB Error:", err));

// --- VIEW ENGINE ---
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// --- MIDDLEWARE ---
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));
app.use(
  session({
    secret: process.env.SESSION_SECRET || "hms_secret_2026",
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({ mongoUrl: process.env.MONGO_URI }),
    cookie: { maxAge: 1000 * 60 * 60 * 24 },
  }),
);

// --- AUTH MIDDLEWARE ---
const isAuth = (req, res, next) => {
  if (req.session && req.session.user) {
    return next(); // Moves to the next function
  }
  res.redirect("/login");
};

// --- ROUTES ---

// 1. Dashboard Logic
app.get("/", async (req, res) => {
  if (!req.session.user) return res.render("auth-gateway");

  const user = req.session.user;
  const searchTerm = req.query.search || "";

  try {
    if (user.role === "patient") {
      const patientData = await Patient.findOne({
        email: user.email.toLowerCase(),
      });
      if (!patientData)
        return res.render("patient-details", {
          patient: null,
          prescriptions: [],
          appointments: [],
          user,
        });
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
        user,
      });
    }

    let query = {};
    if (searchTerm) {
      query = { name: { $regex: searchTerm, $options: "i" } };
    }

    const patients = await Patient.find(query).sort({ createdAt: -1 });
    const doctorsList = await User.find({ role: "doctor" });
    const appointments = await Appointment.find({}).sort({ date: 1 });

    res.render("index", {
      patients,
      appointments,
      doctorsList,
      user,
      searchTerm,
    });
  } catch (err) {
    res.status(500).send("Dashboard Error: " + err.message);
  }
});

// 2. Add Patient (RECEPTION ONLY)
// Note: 'isAuth' is passed as a reference, NOT called with ()
app.post("/add-patient", isAuth, async (req, res) => {
  if (req.session.user.role !== "reception") {
    return res.status(403).send("Unauthorized");
  }
  try {
    const newPatient = new Patient({
      name: req.body.name,
      email: req.body.email.toLowerCase(),
      age: req.body.age,
      gender: req.body.gender,
      contact: req.body.contact,
    });
    await newPatient.save();
    res.redirect("/");
  } catch (err) {
    res.status(400).send("Error adding patient: " + err.message);
  }
});
// DELETE PATIENT (RECEPTION ONLY)
app.post("/delete-patient/:id", isAuth, async (req, res) => {
  // Security check: Only reception can delete
  if (req.session.user.role !== "reception") {
    return res
      .status(403)
      .send("Unauthorized: Only Receptionists can remove records.");
  }

  try {
    await Patient.findByIdAndDelete(req.params.id);

    // Optional: Delete their appointments and prescriptions too for a clean database
    await Appointment.deleteMany({ patientId: req.params.id });
    await Prescription.deleteMany({ patientId: req.params.id });

    res.redirect("/");
  } catch (err) {
    res.status(500).send("Error deleting patient: " + err.message);
  }
});

// 3. Patient Profile
app.get("/patient/:id", isAuth, async (req, res) => {
  try {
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
  } catch (err) {
    res.status(404).send("Patient not found");
  }
});

// 4. Add Prescription (DOCTOR ONLY)
app.post("/add-prescription/:id", isAuth, async (req, res) => {
  if (req.session.user.role !== "doctor")
    return res.status(403).send("Doctors only");
  try {
    const newPres = new Prescription({
      patientId: req.params.id,
      doctorName: req.session.user.name,
      medications: req.body.medications,
      instructions: req.body.instructions,
    });
    await newPres.save();
    res.redirect(`/patient/${req.params.id}`);
  } catch (err) {
    res.status(500).send("Error");
  }
});

// 5. Auth Routes
app.get("/login", (req, res) => res.render("login"));
app.get("/register", (req, res) => res.render("register"));

app.post("/register", async (req, res) => {
  try {
    const hashedPassword = await bcrypt.hash(req.body.password, 10);
    const newUser = new User({
      name: req.body.name,
      email: req.body.email.toLowerCase(),
      password: hashedPassword,
      role: req.body.role.toLowerCase(),
    });
    await newUser.save();
    res.redirect("/login");
  } catch (err) {
    res.status(400).send("Register Error");
  }
});

app.post("/login", async (req, res) => {
  const user = await User.findOne({ email: req.body.email.toLowerCase() });
  if (user && (await bcrypt.compare(req.body.password, user.password))) {
    req.session.user = {
      id: user._id,
      name: user.name,
      role: user.role,
      email: user.email,
    };
    return res.redirect("/");
  }
  res.send("Invalid credentials");
});
// DELETE DOCTOR (RECEPTION ONLY)
app.post("/delete-doctor/:id", isAuth, async (req, res) => {
  // Security check
  if (req.session.user.role !== "reception") {
    return res.status(403).send("Unauthorized");
  }

  try {
    // Find the user by ID and ensure they are actually a doctor before deleting
    const userToDelete = await User.findById(req.params.id);

    if (userToDelete && userToDelete.role === "doctor") {
      await User.findByIdAndDelete(req.params.id);
      res.redirect("/");
    } else {
      res.status(400).send("User is not a doctor or does not exist.");
    }
  } catch (err) {
    res.status(500).send("Error deleting doctor: " + err.message);
  }
});

app.get("/logout", (req, res) => req.session.destroy(() => res.redirect("/")));

app.listen(3000, () =>
  console.log("🚀 Server running at http://localhost:3000"),
);
