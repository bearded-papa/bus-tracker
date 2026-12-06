import unittest, sys, os, io, zipfile
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import gtfs

class ShapeMemory(unittest.TestCase):
    def feed(self):
        b = io.BytesIO()
        with zipfile.ZipFile(b, "w") as z:
            z.writestr("shapes.txt", "shape_id,shape_pt_sequence,shape_pt_lat,shape_pt_lon\nA,2,53.1,-1.2\nA,1,53.0,-1.0\nA,3,53.2,-1.4\nB,1,1,1\n")
        return zipfile.ZipFile(b)
    def test_flat_arrays_in_sequence_order(self):
        out = gtfs.load_shapes(self.feed(), {"A"})
        self.assertEqual(list(out), ["A"])
        self.assertEqual(gtfs.pairs(out["A"]), [(53.0, -1.0), (53.1, -1.2), (53.2, -1.4)])
    def test_simplify_same_as_before(self):
        out = gtfs.load_shapes(self.feed(), {"A"})
        self.assertEqual(gtfs.simplify(gtfs.pairs(out["A"])), gtfs.simplify([(53.0, -1.0), (53.1, -1.2), (53.2, -1.4)]))

if __name__ == "__main__":
    unittest.main()
